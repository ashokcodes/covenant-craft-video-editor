/** The file that is currently open for source preview and playback. */
import {
  AudioSampleSink,
  EncodedPacketSink,
  type Input,
  type InputAudioTrack,
  type InputVideoTrack,
  type VideoSample,
  VideoSampleSink,
} from 'mediabunny'
import type { Frame, MediaInfo, Source } from '../model/protocol'
import { toMicros } from '../model/time'
import { createInput } from './input'

export interface VideoPart {
  track: InputVideoTrack
  sink: VideoSampleSink
  width: number
  height: number
  /** Presentation timestamps of every frame in seconds, as stored in the file. */
  timestamps: number[]
}

export interface Clip {
  input: Input
  video: VideoPart | null
  audio: { track: InputAudioTrack; sink: AudioSampleSink } | null
  /** First and last moment of the file, in seconds. */
  start: number
  end: number
}

let clip: Clip | null = null

export function requireClip(): Clip {
  if (!clip) throw new Error('No file is open')
  return clip
}

export function requireVideo(): Clip & { video: VideoPart } {
  const current = requireClip()
  if (!current.video) throw new Error('This file has no video')
  return current as Clip & { video: VideoPart }
}

async function readVideo(track: InputVideoTrack): Promise<{ part: VideoPart; end: number }> {
  if (!(await track.canDecode())) {
    throw new Error(`This PC can't decode the video codec (${(await track.getCodec()) ?? 'unknown'})`)
  }
  const timestamps: number[] = []
  let end = 0
  for await (const packet of new EncodedPacketSink(track).packets(undefined, undefined, { metadataOnly: true })) {
    // Packets that end before zero are trimmed away by the container and never shown.
    if (packet.timestamp + packet.duration <= 0) continue
    timestamps.push(packet.timestamp)
    end = Math.max(end, packet.timestamp + packet.duration)
  }
  if (timestamps.length === 0) throw new Error('This file has no video frames')
  // Packets arrive in decode order, which differs from display order when there are B-frames.
  timestamps.sort((a, b) => a - b)
  const width = await track.getDisplayWidth()
  const height = await track.getDisplayHeight()
  return { part: { track, sink: new VideoSampleSink(track), width, height, timestamps }, end }
}

export async function open(source: Source): Promise<MediaInfo> {
  const input = createInput(source)
  try {
    const videoTrack = await input.getPrimaryVideoTrack()
    const audioTrack = await input.getPrimaryAudioTrack()
    const audioDecodable = audioTrack ? await audioTrack.canDecode() : false
    if (!videoTrack && !audioDecodable) throw new Error('This file has nothing that can be played')

    const video = videoTrack ? await readVideo(videoTrack) : null
    const audio = audioTrack && audioDecodable ? { track: audioTrack, sink: new AudioSampleSink(audioTrack) } : null
    const start = Math.max(0, video ? video.part.timestamps[0] : await audioTrack!.getFirstTimestamp())
    const end = video ? video.end : await audioTrack!.computeDuration()

    clip?.input.dispose()
    clip = { input, video: video?.part ?? null, audio, start, end }

    return {
      hasVideo: video !== null,
      width: video?.part.width ?? 0,
      height: video?.part.height ?? 0,
      frameCount: video?.part.timestamps.length ?? 0,
      startUs: toMicros(start),
      durationUs: toMicros(end - start),
      videoCodec: videoTrack ? ((await videoTrack.getCodec()) ?? 'unknown') : null,
      audioCodec: audioTrack ? ((await audioTrack.getCodec()) ?? 'unknown') : null,
      audioDecodable,
      audioSampleRate: audio ? await audio.track.getSampleRate() : null,
    }
  } catch (error) {
    input.dispose()
    throw error
  }
}

/** Time halfway through a frame, so rounding can never select its neighbour. */
export function midpoint({ video, end }: Clip & { video: VideoPart }, index: number): number {
  const { timestamps } = video
  const next = index + 1 < timestamps.length ? timestamps[index + 1] : end
  return (timestamps[index] + next) / 2
}

/** Index of the frame on screen at a given time. */
export function frameAt({ timestamps }: VideoPart, seconds: number): number {
  let low = 0
  let high = timestamps.length - 1
  while (low < high) {
    const middle = (low + high + 1) >> 1
    // The tolerance absorbs rounding to whole microseconds.
    if (timestamps[middle] <= seconds + 1e-5) low = middle
    else high = middle - 1
  }
  return low
}

export function toFrame({ video }: { video: VideoPart }, sample: VideoSample, index: number, maxWidth = Infinity): Frame {
  const scale = Math.min(1, maxWidth / video.width)
  const width = Math.round(video.width * scale)
  const height = Math.round(video.height * scale)
  const canvas = new OffscreenCanvas(width, height)
  sample.draw(canvas.getContext('2d')!, 0, 0, width, height)
  return { index, timestampUs: toMicros(sample.timestamp), bitmap: canvas.transferToImageBitmap() }
}

export async function frame(index: number): Promise<Frame> {
  const current = requireVideo()
  if (index < 0 || index >= current.video.timestamps.length) throw new Error(`Frame ${index} is out of range`)
  const sample = await current.video.sink.getSample(midpoint(current, index))
  if (!sample) throw new Error(`Frame ${index} could not be decoded`)
  try {
    return toFrame(current, sample, index)
  } finally {
    sample.close()
  }
}
