/** Renders timeline frames: decodes every visible clip and hands the stack to the compositor. */
import type { VideoSample, VideoSampleSink } from 'mediabunny'
import type { Frame } from '../model/protocol'
import { type Clip, type Layer, type Sequence, allClips, clipEnd, frameCount, frameTime, layersAt } from '../model/sequence'
import { type Picture, type Size, compositor } from './compositor'
import { type OpenedMedia, hasMedia, openMedia } from './mediaPool'
import { type Matte, matteFor, matteSoon, steady } from './segment'
import { titlePicture } from './titles'

/** How far ahead of a cut the next decoder is opened. */
const PRELOAD_US = 1_500_000
/** Decoded pictures kept for redrawing a still frame, for example while a slider is dragged. */
const CACHE_SIZE = 8

/** Steps forwards through one source, returning the frame on screen at each requested time. */
class Reader {
  private samples: AsyncGenerator<VideoSample, void, unknown>
  private current: VideoSample | null = null
  private next: VideoSample | null = null
  private started = false

  constructor(sink: VideoSampleSink, from: number) {
    this.samples = sink.samples(from)
  }

  private async pull(): Promise<VideoSample | null> {
    const result = await this.samples.next()
    return result.done ? null : result.value
  }

  async at(time: number): Promise<VideoSample | null> {
    if (!this.started) {
      this.started = true
      this.current = await this.pull()
      this.next = await this.pull()
    }
    while (this.next && this.next.timestamp <= time) {
      this.current?.close()
      this.current = this.next
      this.next = await this.pull()
    }
    return this.current
  }

  async close(): Promise<void> {
    this.current?.close()
    this.next?.close()
    this.current = this.next = null
    await this.samples.return()
  }
}

const sourceTime = (start: number, clip: Clip, time: number) =>
  // Half a millisecond absorbs rounding to whole microseconds.
  start + (clip.offset + Math.max(0, time - clip.start)) / 1e6 + 0.0005

async function createReader(clip: Clip, time: number): Promise<Reader | null> {
  const media = await openMedia(clip.mediaId)
  if (!media.video) return null
  const from = sourceTime(media.video.start, clip, time)
  const reader = new Reader(media.video.sink, from)
  await reader.at(from)
  return reader
}

const release = (reader: Promise<Reader | null>) => void reader.then((r) => r?.close()).catch(() => {})

/** A decoded picture ready to composite, and how to let go of it. */
interface Decoded {
  image: Picture['image']
  width: number
  height: number
  /** When the picture was taken in its source, which tells it apart from others. */
  time: number
  done: () => void
}

function decoded(media: OpenedMedia, sample: VideoSample): Decoded {
  const { width, height } = media.video!
  if (sample.rotation === 0) {
    const frame = sample.toVideoFrame()
    return { image: frame, width: frame.displayWidth, height: frame.displayHeight, time: sample.timestamp, done: () => frame.close() }
  }
  // Turned footage is drawn upright first.
  const canvas = new OffscreenCanvas(width, height)
  sample.draw(canvas.getContext('2d')!, 0, 0, width, height)
  return { image: canvas, width, height, time: sample.timestamp, done: () => {} }
}

const cache = new Map<string, ImageBitmap>()

/** Decodes one picture on its own, remembering the last few. */
async function stillPicture(clip: Clip, media: OpenedMedia, time: number): Promise<Decoded | null> {
  const at = sourceTime(media.video!.start, clip, time)
  const key = `${clip.mediaId}@${Math.round(at * 1e6)}`
  let bitmap = cache.get(key)
  if (bitmap) cache.delete(key)
  else {
    const sample = await media.video!.sink.getSample(at)
    if (!sample) return null
    const picture = decoded(media, sample)
    try {
      bitmap = await createImageBitmap(picture.image)
    } finally {
      picture.done()
      sample.close()
    }
  }
  cache.set(key, bitmap)
  for (const [oldest, old] of cache) {
    if (cache.size <= CACHE_SIZE) break
    old.close()
    cache.delete(oldest)
  }
  // Copied, so that eviction by a later layer can't close a picture still in use.
  const copy = await createImageBitmap(bitmap)
  return { image: copy, width: copy.width, height: copy.height, time: at, done: () => copy.close() }
}

/** The sequence's own size, or smaller if it is wider than allowed. */
export function scaledSize({ width, height }: Sequence, maxWidth = Infinity): Size {
  const scale = Math.min(1, maxWidth / width)
  return { width: Math.round(width * scale), height: Math.round(height * scale), scale }
}

export async function* sequenceFrames(
  sequence: Sequence,
  first: number,
  last = frameCount(sequence) - 1,
  size = scaledSize(sequence),
  /** Whether every frame must be cut out precisely, as for export, even if that is slower than playback. */
  exact = false,
): AsyncGenerator<Frame, void> {
  const render = await compositor()
  // Times at which the set of visible clips can change.
  const cuts = [...new Set(allClips(sequence).flatMap((c) => [c.start, clipEnd(c)]))].sort((a, b) => a - b)
  const readers = new Map<string, Promise<Reader | null>>()
  const still = first === last
  /** The latest cut-out of each clip. */
  const mattes = new Map<string, Matte>()

  /** Where the people are in a clip's picture, or nothing if its background isn't blurred. */
  async function cutOut(clip: Clip, picture: Decoded): Promise<Matte | undefined> {
    if (clip.title || clip.props.blur <= 0) return undefined
    const key = `${clip.mediaId}@${Math.round(picture.time * 1e6)}`
    const previous = mattes.get(clip.id)
    if (still || exact || !previous) {
      const found = await matteFor(key, picture.image, picture.width, picture.height)
      const result = exact ? steady(found, previous, clip.props.blurSmoothing) : found
      mattes.set(clip.id, result)
      return result
    }
    // While playing, the newest answer is used so that nothing waits.
    matteSoon(key, picture.image, picture.width, picture.height, (matte) => mattes.set(clip.id, matte))
    return mattes.get(clip.id)
  }

  const reader = (clip: Clip, time: number) => {
    let existing = readers.get(clip.id)
    if (!existing) {
      existing = createReader(clip, time)
      // Failures are reported when the clip is drawn, not while preloading.
      existing.catch(() => {})
      readers.set(clip.id, existing)
    }
    return existing
  }

  async function picture({ clip }: Layer, time: number): Promise<Decoded | null> {
    if (clip.title) {
      const image = titlePicture(clip.title, size.width, size.height)
      return { image, width: image.width, height: image.height, time: 0, done: () => {} }
    }
    // Files still being read or converted are left out rather than failing the frame.
    if (!hasMedia(clip.mediaId)) return null
    const media = await openMedia(clip.mediaId)
    if (media.image) return { image: media.image, width: media.image.width, height: media.image.height, time: 0, done: () => {} }
    if (!media.video) return null
    if (still) return stillPicture(clip, media, time)
    const sample = await (await reader(clip, time))?.at(sourceTime(media.video.start, clip, time))
    return sample ? decoded(media, sample) : null
  }

  try {
    for (let index = first; index <= last; index++) {
      const time = frameTime(sequence, index)
      const layers = layersAt(sequence, time)
      const pictures: Picture[] = []
      const held: Decoded[] = []
      let bitmap: ImageBitmap
      try {
        for (const layer of layers) {
          const result = await picture(layer, time)
          if (!result) continue
          held.push(result)
          const { image, width, height } = result
          const lut = sequence.luts?.find((l) => l.id === layer.clip.lutId)
          const matte = await cutOut(layer.clip, result)
          pictures.push({ image, width, height, matte, props: layer.clip.props, curves: layer.clip.curves, masks: layer.clip.masks, lut, seed: index, alpha: layer.alpha, blend: layer.blend })
        }
        bitmap = render(size, pictures)
      } finally {
        for (const item of held) item.done()
      }

      if (!still) {
        const wanted = new Set(layers.map((l) => l.clip.id))
        const cut = cuts.find((c) => c > time + 500)
        if (cut !== undefined && cut - time < PRELOAD_US && last > index) {
          for (const { clip } of layersAt(sequence, cut)) {
            wanted.add(clip.id)
            if (hasMedia(clip.mediaId)) void reader(clip, cut)
          }
        }
        for (const [id, open] of readers) {
          if (wanted.has(id)) continue
          readers.delete(id)
          release(open)
        }
      }

      yield { index, timestampUs: time, bitmap }
    }
  } finally {
    for (const open of readers.values()) release(open)
  }
}

/** Frames in descending order, rendered a block at a time. */
export async function* sequenceFramesReversed(
  sequence: Sequence,
  from: number,
  blockSize: number,
  maxWidth: number,
): AsyncGenerator<Frame, void> {
  for (let high = from; high >= 0; high -= blockSize) {
    const block: Frame[] = []
    try {
      const size = scaledSize(sequence, maxWidth)
      for await (const frame of sequenceFrames(sequence, Math.max(0, high - blockSize + 1), high, size)) block.push(frame)
      while (block.length) yield block.pop()!
    } finally {
      for (const frame of block) frame.bitmap.close()
    }
  }
}
