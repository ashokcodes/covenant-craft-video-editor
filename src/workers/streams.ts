/** Sequential decoding for playback. The UI pulls one item at a time, which provides back-pressure. */
import type { AudioChunk, Frame } from '../model/protocol'
import { toMicros } from '../model/time'
import { type Sequence, frameCount, frameIndex } from '../model/sequence'
import { type Clip, type VideoPart, frameAt, midpoint, requireClip, toFrame } from './clip'
import { mixAudio } from './mixer'
import { sequenceFrames, sequenceFramesReversed } from './sequenceVideo'

/** Reverse playback decodes in blocks, held in memory at reduced size. */
const REVERSE_BLOCK = 30
const REVERSE_WIDTH = 960

interface Stream {
  video: AsyncGenerator<Frame, void> | null
  audio: AsyncGenerator<AudioChunk, void> | null
}

const streams = new Map<number, Stream>()
let nextId = 1

async function* forwardFrames(clip: Clip & { video: VideoPart }, from: number): AsyncGenerator<Frame, void> {
  for await (const sample of clip.video.sink.samples(midpoint(clip, from))) {
    try {
      yield toFrame(clip, sample, frameAt(clip.video, sample.timestamp))
    } finally {
      sample.close()
    }
  }
}

async function* reverseFrames(clip: Clip & { video: VideoPart }, from: number): AsyncGenerator<Frame, void> {
  const { timestamps, sink } = clip.video
  for (let high = from; high >= 0; high -= REVERSE_BLOCK) {
    const low = Math.max(0, high - REVERSE_BLOCK + 1)
    const block: Frame[] = []
    try {
      const stop = high + 1 < timestamps.length ? timestamps[high + 1] : clip.end
      for await (const sample of sink.samples(midpoint(clip, low), stop)) {
        try {
          block.push(toFrame(clip, sample, frameAt(clip.video, sample.timestamp), REVERSE_WIDTH))
        } finally {
          sample.close()
        }
      }
      while (block.length) yield block.pop()!
    } finally {
      for (const frame of block) frame.bitmap.close()
    }
  }
}

async function* audioChunks(clip: Clip, from: number): AsyncGenerator<AudioChunk, void> {
  for await (const sample of clip.audio!.sink.samples(from)) {
    try {
      const channels = Array.from({ length: sample.numberOfChannels }, (_, planeIndex) => {
        const options = { planeIndex, format: 'f32-planar' as const }
        const data = new Float32Array(sample.allocationSize(options) / Float32Array.BYTES_PER_ELEMENT)
        sample.copyTo(data, options)
        return data
      })
      yield { timestampUs: toMicros(sample.timestamp), sampleRate: sample.sampleRate, channels }
    } finally {
      sample.close()
    }
  }
}

export function startStream(fromUs: number, reverse: boolean): number {
  const clip = requireClip()
  const from = fromUs / 1_000_000
  const withVideo = clip.video ? (clip as Clip & { video: VideoPart }) : null
  const index = withVideo ? frameAt(withVideo.video, from) : 0
  return addStream({
    video: withVideo ? (reverse ? reverseFrames(withVideo, index) : forwardFrames(withVideo, index)) : null,
    audio: clip.audio && !reverse ? audioChunks(clip, from) : null,
  })
}

export function startSequenceStream(sequence: Sequence, fromUs: number, reverse: boolean): number {
  const index = Math.min(frameIndex(sequence, fromUs), frameCount(sequence) - 1)
  return addStream({
    video: reverse
      ? sequenceFramesReversed(sequence, index, REVERSE_BLOCK, REVERSE_WIDTH)
      : sequenceFrames(sequence, index),
    audio: reverse ? null : mixAudio(sequence, fromUs),
  })
}

function addStream(stream: Stream): number {
  const id = nextId++
  streams.set(id, stream)
  return id
}

export async function nextFrame(id: number): Promise<Frame | null> {
  const result = await streams.get(id)?.video?.next()
  return result && !result.done ? result.value : null
}

export async function nextAudio(id: number): Promise<AudioChunk | null> {
  const result = await streams.get(id)?.audio?.next()
  return result && !result.done ? result.value : null
}

export async function stopStream(id: number): Promise<null> {
  const stream = streams.get(id)
  streams.delete(id)
  // Waits behind any decode in progress, then releases the decoders.
  await Promise.allSettled([stream?.video?.return(), stream?.audio?.return()])
  return null
}

export const stopAllStreams = (): Promise<unknown> => Promise.all([...streams.keys()].map(stopStream))
