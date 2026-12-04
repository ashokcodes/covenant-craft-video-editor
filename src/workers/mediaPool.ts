/** The files used by the timeline, opened on demand and kept open while they're referenced. */
import { AudioSampleSink, type Input, VideoSampleSink } from 'mediabunny'
import type { MediaKind } from '../model/media'
import type { Source } from '../model/protocol'
import { createInput } from './input'

export interface MediaReference {
  id: string
  kind: MediaKind
  source: Source
}

export interface OpenedMedia {
  input: Input | null
  video: { sink: VideoSampleSink; width: number; height: number; start: number } | null
  audio: { sink: AudioSampleSink; start: number } | null
  image: ImageBitmap | null
}

const references = new Map<string, MediaReference>()
const opened = new Map<string, Promise<OpenedMedia>>()

async function load({ kind, source }: MediaReference): Promise<OpenedMedia> {
  if (kind === 'image') return { input: null, video: null, audio: null, image: await createImageBitmap(source as Blob) }
  const input = createInput(source)
  try {
    const videoTrack = await input.getPrimaryVideoTrack()
    const audioTrack = await input.getPrimaryAudioTrack()
    const usableAudio = audioTrack && (await audioTrack.canDecode()) ? audioTrack : null
    // Picture and sound share one origin, so they stay in step.
    const first = videoTrack ? await videoTrack.getFirstTimestamp() : usableAudio ? await usableAudio.getFirstTimestamp() : 0
    const start = Math.max(0, first)
    return {
      input,
      video: videoTrack
        ? {
            sink: new VideoSampleSink(videoTrack),
            width: await videoTrack.getDisplayWidth(),
            height: await videoTrack.getDisplayHeight(),
            start,
          }
        : null,
      audio: usableAudio ? { sink: new AudioSampleSink(usableAudio), start } : null,
      image: null,
    }
  } catch (error) {
    input.dispose()
    throw error
  }
}

function dispose(media: Promise<OpenedMedia>): void {
  void media.then((m) => {
    m.input?.dispose()
    m.image?.close()
  }, () => {})
}

export function setReferences(next: MediaReference[]): void {
  references.clear()
  for (const reference of next) references.set(reference.id, reference)
  for (const [id, media] of opened) {
    if (!references.has(id)) {
      opened.delete(id)
      dispose(media)
    }
  }
}

export const hasMedia = (id: string): boolean => references.has(id)

export function openMedia(id: string): Promise<OpenedMedia> {
  let media = opened.get(id)
  if (!media) {
    const reference = references.get(id)
    if (!reference) return Promise.reject(new Error('A clip refers to a file that is no longer in the bin'))
    media = load(reference)
    // A failed open is retried next time.
    media.catch(() => opened.delete(id))
    opened.set(id, media)
  }
  return media
}
