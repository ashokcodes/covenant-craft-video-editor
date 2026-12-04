import { type Clip, TITLE_MEDIA } from '../../model/sequence'
import type { MediaItem } from './libraryStore'

/** The files a worker needs in order to render the timeline. */
export const sequenceMedia = (items: MediaItem[]) =>
  items.filter((i) => i.status === 'ready').map((i) => ({ id: i.id, kind: i.details!.kind, source: i.source }))

/** Names of files that clips use but that can't be read yet, or at all. */
export function unreadyMedia(clips: Clip[], items: MediaItem[]): string[] {
  const ids = new Set(clips.map((c) => c.mediaId).filter((id) => id !== TITLE_MEDIA))
  return [...ids]
    .map((id) => items.find((i) => i.id === id))
    .filter((item) => item?.status !== 'ready')
    .map((item) => item?.name ?? 'a removed file')
}
