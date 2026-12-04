/** Mixes the sound of every audio track into one continuous stereo stream at a fixed rate. */
import type { AudioSample, AudioSampleSink } from 'mediabunny'
import { type AudioSpan, type Clip, type Sequence, audioSpans, gainAt, sequenceEnd } from '../model/sequence'
import type { AudioChunk } from '../model/protocol'
import { type OpenedMedia, hasMedia, openMedia } from './mediaPool'

export const MIX_RATE = 48_000
const CHUNK = MIX_RATE / 10
/** Clips starting this soon have their decoder opened in advance. */
const PRELOAD_US = 1_000_000

interface Block {
  start: number
  rate: number
  left: Float32Array
  right: Float32Array
}

const end = (block: Block) => block.start + block.left.length / block.rate

function toStereo(sample: AudioSample): Block {
  const planes = Array.from({ length: sample.numberOfChannels }, (_, planeIndex) => {
    const options = { planeIndex, format: 'f32-planar' as const }
    const data = new Float32Array(sample.allocationSize(options) / Float32Array.BYTES_PER_ELEMENT)
    sample.copyTo(data, options)
    return data
  })
  let [left, right = planes[0]] = planes
  if (planes.length >= 6) {
    // 5.1 order is L R C LFE Ls Rs. Fold centre and surrounds into the front pair.
    const [l, r, c, , ls, rs] = planes
    const scale = 1 / (1 + 2 * Math.SQRT1_2)
    left = l.map((v, i) => (v + Math.SQRT1_2 * (c[i] + ls[i])) * scale)
    right = r.map((v, i) => (v + Math.SQRT1_2 * (c[i] + rs[i])) * scale)
  }
  return { start: sample.timestamp, rate: sample.sampleRate, left, right }
}

/** Reads one clip's sound in order, resampling to the mix rate. */
class Reader {
  private samples: AsyncGenerator<AudioSample, void, unknown>
  private blocks: Block[] = []
  private done = false

  constructor(sink: AudioSampleSink, from: number) {
    this.samples = sink.samples(from)
  }

  async fill(until: number): Promise<void> {
    while (!this.done && (this.blocks.length === 0 || end(this.blocks.at(-1)!) <= until)) {
      const next = await this.samples.next()
      if (next.done) this.done = true
      else {
        this.blocks.push(toStereo(next.value))
        next.value.close()
      }
    }
  }

  /** Adds `count` output samples, the first taken from source time `from`, onto the mix. */
  async mix(
    left: Float32Array,
    right: Float32Array,
    offset: number,
    count: number,
    from: number,
    gain: (i: number) => number,
  ): Promise<void> {
    await this.fill(from + count / MIX_RATE + 0.01)
    while (this.blocks.length && end(this.blocks[0]) < from - 0.01) this.blocks.shift()
    let b = 0
    for (let i = 0; i < count; i++) {
      const time = from + i / MIX_RATE
      while (b < this.blocks.length && end(this.blocks[b]) <= time) b++
      const block = this.blocks[b]
      if (!block) break
      const position = (time - block.start) * block.rate
      // Before the first sample there is only silence.
      if (position < -0.5) continue
      const index = Math.max(0, Math.floor(position))
      const fraction = Math.max(0, position - index)
      const following = this.blocks[b + 1]
      const read = (channel: 'left' | 'right') => {
        const a = block[channel][index] ?? 0
        const next = index + 1 < block[channel].length ? block[channel][index + 1] : (following?.[channel][0] ?? a)
        return a + (next - a) * fraction
      }
      const level = gain(i)
      left[offset + i] += read('left') * level
      right[offset + i] += read('right') * level
    }
  }

  async close(): Promise<void> {
    this.done = true
    await this.samples.return()
  }
}

export async function* mixAudio(sequence: Sequence, fromUs: number): AsyncGenerator<AudioChunk, void> {
  const spans = audioSpans(sequence).filter((s) => hasMedia(s.clip.mediaId))
  const total = Math.round((sequenceEnd(sequence) / 1e6) * MIX_RATE)
  const toSample = (micros: number) => Math.round((micros / 1e6) * MIX_RATE)
  const readers = new Map<string, Promise<Reader | null>>()

  const sourceTime = (media: OpenedMedia, clip: Clip, sample: number) =>
    media.audio!.start + clip.offset / 1e6 + (sample - toSample(clip.start)) / MIX_RATE

  const reader = (clip: Clip, sample: number): Promise<Reader | null> => {
    let existing = readers.get(clip.id)
    if (!existing) {
      existing = openMedia(clip.mediaId).then(async (media) => {
        if (!media.audio) return null
        const created = new Reader(media.audio.sink, sourceTime(media, clip, sample))
        await created.fill(sourceTime(media, clip, sample))
        return created
      })
      // Failures are reported when the clip is mixed, not while preloading.
      existing.catch(() => {})
      readers.set(clip.id, existing)
    }
    return existing
  }

  try {
    for (let position = toSample(fromUs); position < total; position += CHUNK) {
      const count = Math.min(CHUNK, total - position)
      const left = new Float32Array(count)
      const right = new Float32Array(count)
      const timeUs = Math.round((position / MIX_RATE) * 1e6)
      for (const span of spans) {
        const { clip } = span
        const first = Math.max(position, toSample(clip.start))
        const last = Math.min(position + count, toSample(span.to))
        if (last > first) {
          const source = await reader(clip, first)
          if (source) {
            const media = await openMedia(clip.mediaId)
            const gain = (i: number) => gainAt(span, ((first + i) / MIX_RATE) * 1e6)
            await source.mix(left, right, first - position, last - first, sourceTime(media, clip, first), gain)
          }
        } else if (clip.start > timeUs && clip.start - timeUs < PRELOAD_US) {
          void reader(clip, toSample(clip.start))
        } else if (toSample(span.to) <= position && readers.has(clip.id)) {
          const finished = readers.get(clip.id)!
          readers.delete(clip.id)
          void finished.then((r) => r?.close()).catch(() => {})
        }
      }
      // Overlapping or amplified sound can exceed full scale.
      for (const channel of [left, right]) for (let i = 0; i < count; i++) channel[i] = Math.min(1, Math.max(-1, channel[i]))
      yield { timestampUs: timeUs, sampleRate: MIX_RATE, channels: [left, right] }
    }
  } finally {
    await Promise.allSettled([...readers.values()].map(async (r) => (await r)?.close()))
  }
}
