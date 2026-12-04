/** Renders the whole timeline into an MP4 file, using the same compositor and mixer as the preview. */
import {
  AudioSample,
  AudioSampleSource,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  QUALITY_VERY_HIGH,
  StreamTarget,
  VideoSample,
  VideoSampleSource,
  canEncodeAudio,
  canEncodeVideo,
} from 'mediabunny'
import type { ExportResult } from '../model/protocol'
import { type Sequence, allClips, audioSpans, frameCount } from '../model/sequence'
import { hasMedia } from './mediaPool'
import { mixAudio } from './mixer'
import { sequenceFrames } from './sequenceVideo'

const AUDIO_BITRATE = 192_000

export async function exportSequence(
  sequence: Sequence,
  width: number,
  height: number,
  write: (data: Uint8Array<ArrayBuffer>, position: number) => Promise<void>,
  onProgress: (fraction: number) => void,
): Promise<ExportResult> {
  const startedAt = performance.now()
  const total = frameCount(sequence)
  if (total <= 0) throw new Error('The timeline is empty')

  const hardware = await canEncodeVideo('avc', { width, height, hardwareAcceleration: 'prefer-hardware' })
  if (!hardware && !(await canEncodeVideo('avc', { width, height }))) {
    throw new Error(`This PC can't encode H.264 at ${width}x${height}`)
  }
  const hasAudio = audioSpans(sequence).some((s) => hasMedia(s.clip.mediaId))
  // Electron on Linux has no AAC encoder. The sound is then written uncompressed, and FFmpeg encodes it afterwards.
  const encodeAudioLater = hasAudio && !(await canEncodeAudio('aac'))

  let bytes = 0
  const target = new StreamTarget(
    new WritableStream({
      async write({ data, position }) {
        bytes = Math.max(bytes, position + data.byteLength)
        // Copied, because the buffer is handed over to another thread.
        await write(new Uint8Array(data), position)
      },
    }),
    { chunked: true },
  )
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target })
  const videoSource = new VideoSampleSource({
    codec: 'avc',
    // Grain is fine detail that changes every frame, which a lower rate would smear.
    bitrate: allClips(sequence).some((c) => c.props.grain > 0) ? QUALITY_VERY_HIGH : QUALITY_HIGH,
    hardwareAcceleration: hardware ? 'prefer-hardware' : 'no-preference',
  })
  output.addVideoTrack(videoSource)
  const audioSource = hasAudio ? new AudioSampleSource(encodeAudioLater ? { codec: 'pcm-s16' } : { codec: 'aac', bitrate: AUDIO_BITRATE }) : null
  if (audioSource) output.addAudioTrack(audioSource)

  let videoFrames = 0
  const writeVideo = async () => {
    const size = { width, height, scale: Math.min(width / sequence.width, height / sequence.height) }
    for await (const frame of sequenceFrames(sequence, 0, total - 1, size, true)) {
      const sample = new VideoSample(frame.bitmap, { timestamp: frame.index / sequence.fps, duration: 1 / sequence.fps })
      try {
        await videoSource.add(sample)
      } finally {
        sample.close()
        frame.bitmap.close()
      }
      videoFrames++
      onProgress(videoFrames / total)
    }
    videoSource.close()
  }

  const writeAudio = async () => {
    if (!audioSource) return
    for await (const { timestampUs, sampleRate, channels } of mixAudio(sequence, 0)) {
      const data = new Float32Array(channels[0].length * 2)
      data.set(channels[0])
      data.set(channels[1], channels[0].length)
      const sample = new AudioSample({ data, format: 'f32-planar', numberOfChannels: 2, sampleRate, timestamp: timestampUs / 1e6 })
      try {
        await audioSource.add(sample)
      } finally {
        sample.close()
      }
    }
    audioSource.close()
  }

  try {
    await output.start()
    // Both tracks are written together so the muxer can interleave them.
    await Promise.all([writeVideo(), writeAudio()])
    await output.finalize()
  } catch (error) {
    await output.cancel()
    throw error
  }

  return { bytes, videoFrames, hasAudio, encodeAudioLater, hardware, elapsedMs: Math.round(performance.now() - startedAt) }
}
