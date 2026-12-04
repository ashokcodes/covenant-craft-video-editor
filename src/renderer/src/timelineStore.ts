/** The sequence being edited, plus how it's being looked at. */
import { create } from 'zustand'
import { type History, commit, createHistory, mapHistory, redo, undo } from '../../model/history'
import {
  type Sequence,
  type SourceMedia,
  type TrackKind,
  addMedia,
  type ClipProps,
  type Title,
  addTitle,
  addTrack,
  allClips,
  appendTime,
  deleteClips,
  emptySequence,
  rippleDelete,
  sequenceEnd,
  setProps,
  setTitle,
  splitAt,
  withLinked,
  withoutMedia,
} from '../../model/sequence'
import { useEditor } from './editorStore'
import type { MediaItem } from './libraryStore'

export type Tool = 'select' | 'cut'

const DISSOLVE_US = 1_000_000
const MIN_ZOOM = 1
const MAX_ZOOM = 800

interface TimelineState {
  history: History<Sequence>
  /** An edit being dragged, shown but not yet committed. */
  draft: Sequence | null
  selection: string[]
  playheadUs: number
  pixelsPerSecond: number
  /** Width of the visible part of the lanes, for zoom-to-fit. */
  viewWidth: number
  snapping: boolean
  tool: Tool
  /** Records an edit and shows the result. */
  apply: (next: Sequence, selection?: string[]) => void
  insert: (item: MediaItem, time: number, trackId?: string) => void
  append: (item: MediaItem) => void
  /** Previews a change to how clips look or sound, without recording it yet. */
  adjust: (ids: string[], change: Partial<ClipProps>) => void
  /** Previews any other change, such as to curves or masks, without recording it yet. */
  rework: (change: (sequence: Sequence) => Sequence) => void
  /** Previews a change to a title's words or style. */
  retitle: (id: string, change: Partial<Title>) => void
  /** Adds a title at the playhead. */
  title: () => void
  /** Blends the selected clips in from the ones before them. */
  dissolve: () => void
  /** Records whatever is being previewed. */
  commitDraft: () => void
  select: (id: string | null, extend?: boolean) => void
  split: (time?: number, ids?: string[]) => void
  remove: (ripple: boolean) => void
  addTrack: (kind: TrackKind) => void
  undo: () => void
  redo: () => void
  forget: (mediaId: string) => void
  /** Replaces the timeline, forgetting its history. */
  reset: (sequence: Sequence) => void
  zoom: (factor: number) => void
  fit: () => void
}

function describe({ id, details }: MediaItem): SourceMedia {
  return {
    id,
    kind: details!.kind,
    durationUs: details!.durationUs,
    width: details!.width,
    height: details!.height,
    fps: details!.fps,
    hasAudio: details!.audioCodec !== null,
  }
}

const clampZoom = (value: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value))

export const useTimeline = create<TimelineState>()((set, get) => {
  /** Drops selected ids that no longer exist, then refreshes the preview. */
  const changed = (history: History<Sequence>, selection = get().selection) => {
    const existing = new Set(allClips(history.present).map((c) => c.id))
    set({ history, draft: null, selection: selection.filter((id) => existing.has(id)) })
    useEditor.getState().showSequence()
  }

  return {
    history: createHistory(emptySequence()),
    draft: null,
    selection: [],
    playheadUs: 0,
    pixelsPerSecond: 60,
    viewWidth: 800,
    snapping: true,
    tool: 'select',

    apply(next, selection) {
      const history = commit(get().history, next)
      if (history === get().history) return set({ draft: null })
      changed(history, selection)
    },

    insert(item, time, trackId) {
      if (item.status !== 'ready') return
      const { sequence, ids } = addMedia(get().history.present, describe(item), time, trackId)
      const first = allClips(get().history.present).length === 0
      get().apply(sequence, ids)
      if (first) get().fit()
    },

    append(item) {
      if (item.details) get().insert(item, appendTime(get().history.present, item.details.kind))
    },

    adjust(ids, change) {
      const base = get().draft ?? get().history.present
      const next = setProps(base, ids, change)
      if (next === base) return
      set({ draft: next })
      useEditor.getState().showSequence()
    },

    rework(change) {
      const base = get().draft ?? get().history.present
      const next = change(base)
      if (next === base) return
      set({ draft: next })
      useEditor.getState().showSequence()
    },

    retitle(id, change) {
      const base = get().draft ?? get().history.present
      const next = setTitle(base, id, change)
      if (next === base) return
      set({ draft: next })
      useEditor.getState().showSequence()
    },

    title() {
      get().commitDraft()
      const { sequence, id } = addTitle(get().history.present, get().playheadUs)
      get().apply(sequence, [id])
    },

    dissolve() {
      get().commitDraft()
      const { history, selection } = get()
      if (selection.length === 0) {
        return useEditor.setState({ status: 'Select the clip after a cut, then add the cross dissolve.' })
      }
      get().apply(setProps(history.present, withLinked(history.present, selection), { dissolve: DISSOLVE_US }))
    },

    commitDraft() {
      const { draft } = get()
      if (draft) get().apply(draft)
    },

    select(id, extend = false) {
      if (id === null) return set({ selection: [] })
      const { history, selection } = get()
      const linked = [...withLinked(history.present, [id])]
      if (!extend) set({ selection: linked })
      else if (selection.includes(id)) set({ selection: selection.filter((s) => !linked.includes(s)) })
      else set({ selection: [...selection, ...linked] })
    },

    split(time = get().playheadUs, ids) {
      const { history, selection } = get()
      const present = history.present
      // Prefer the selected clips, if the playhead is inside any of them.
      let next = ids ? splitAt(present, time, ids) : selection.length ? splitAt(present, time, selection) : present
      if (next === present && !ids) next = splitAt(present, time)
      get().apply(next)
    },

    remove(ripple) {
      const { history, selection } = get()
      if (selection.length === 0) return
      get().apply((ripple ? rippleDelete : deleteClips)(history.present, selection), [])
    },

    addTrack(kind) {
      get().apply(addTrack(get().history.present, kind))
    },

    undo() {
      const history = undo(get().history)
      if (history !== get().history) changed(history)
    },

    redo() {
      const history = redo(get().history)
      if (history !== get().history) changed(history)
    },

    forget(mediaId) {
      set({ history: mapHistory(get().history, (s) => withoutMedia(s, mediaId)) })
    },

    reset(sequence) {
      set({ history: createHistory(sequence), draft: null, selection: [], playheadUs: 0 })
      if (allClips(sequence).length) useEditor.getState().showSequence(0)
    },

    zoom(factor) {
      set({ pixelsPerSecond: clampZoom(get().pixelsPerSecond * factor) })
    },

    fit() {
      const seconds = sequenceEnd(get().history.present) / 1e6
      if (seconds > 0) set({ pixelsPerSecond: clampZoom((get().viewWidth * 0.9) / seconds) })
    },
  }
})
