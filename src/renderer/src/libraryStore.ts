/** The media bin: imported files and their state. */
import { create } from 'zustand'
import { type ConversionPlan, type MediaDetails, isImageName } from '../../model/media'
import type { ProjectMedia } from '../../model/project'
import type { Source } from '../../model/protocol'
import { allClips } from '../../model/sequence'
import { useEditor } from './editorStore'
import { importWorker } from './mediaService'
import { useTimeline } from './timelineStore'

export interface MediaItem {
  id: string
  name: string
  path: string
  status: 'reading' | 'waiting' | 'converting' | 'ready' | 'error'
  /** Conversion progress from 0 to 1. */
  progress: number
  error?: string
  /** The original file, or the URL of its converted copy. */
  source: Source
  converted: boolean
  /** Set when a project refers to a file that isn't there. */
  missing?: boolean
  details?: MediaDetails
  thumbnailUrl?: string
  /** Object URL for showing a still image. */
  imageUrl?: string
}

interface LibraryState {
  items: MediaItem[]
  selectedId: string | null
  importFiles: (files: Iterable<File>) => void
  select: (id: string) => void
  remove: (id: string) => void
  /** Replaces the bin with a project's files, keeping their ids. */
  restore: (files: ProjectMedia[], urls: Record<string, string>) => void
}

// One probe and one conversion at a time. A long conversion doesn't hold up other imports.
let probes = Promise.resolve()
let conversions = Promise.resolve()

export const useLibrary = create<LibraryState>()((set, get) => {
  const find = (id: string) => get().items.find((item) => item.id === id)
  const update = (id: string, changes: Partial<MediaItem>) =>
    set(({ items }) => ({ items: items.map((item) => (item.id === id ? { ...item, ...changes } : item)) }))
  const fail = (id: string, error: unknown) =>
    update(id, { status: 'error', error: (error as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') })

  /** Reads details and a thumbnail. Returns the conversion needed, if any. */
  const read = async (id: string): Promise<ConversionPlan | null> => {
    const item = find(id)
    if (!item) return null
    const result = await importWorker().call('probe', { source: item.source, name: item.name })
    if (!find(id)) return null
    if (result.status === 'convert') {
      if (item.converted) throw new Error("The converted copy still can't be read")
      if (!item.path) throw new Error(`Can't convert: ${result.reason}`)
      return result.plan
    }
    const isImage = result.details.kind === 'image'
    update(id, {
      status: 'ready',
      details: result.details,
      thumbnailUrl: result.thumbnail ? URL.createObjectURL(result.thumbnail) : undefined,
      imageUrl: isImage ? URL.createObjectURL(item.source as Blob) : undefined,
    })
    // Show the first usable import without making the user click it.
    const editor = useEditor.getState()
    if (!get().selectedId && editor.mode === 'source' && !editor.busy) get().select(id)
    return null
  }

  const convert = async (id: string, plan: ConversionPlan) => {
    const item = find(id)
    if (!item) return
    update(id, { status: 'converting', progress: 0 })
    try {
      const url = await window.api.convert(id, item.path, plan)
      if (!find(id)) return void window.api.release(id)
      update(id, { source: url, converted: true, status: 'reading' })
      await read(id)
    } catch (error) {
      fail(id, error)
    }
  }

  const queue = (id: string, prepare: () => Promise<void> = async () => {}) => {
    probes = probes.then(async () => {
      try {
        await prepare()
        const plan = await read(id)
        if (!plan) return
        update(id, { status: 'waiting' })
        conversions = conversions.then(() => convert(id, plan))
      } catch (error) {
        fail(id, error)
      }
    })
  }

  const discard = (item: MediaItem) => {
    if (item.thumbnailUrl) URL.revokeObjectURL(item.thumbnailUrl)
    if (item.imageUrl) URL.revokeObjectURL(item.imageUrl)
    void window.api.release(item.id)
  }

  window.api.onConvertProgress((id, progress) => update(id, { progress }))

  return {
    items: [],
    selectedId: null,

    importFiles(files) {
      for (const file of files) {
        const path = window.api.pathOf(file)
        const existing = path && get().items.find((item) => item.path === path && item.status !== 'error')
        if (existing) continue
        // A file with the name of a missing one takes its place, so its clips come back.
        const lost = get().items.find((item) => item.missing && item.name === file.name)
        const id = lost?.id ?? crypto.randomUUID()
        const added: MediaItem = { id, name: file.name, path, status: 'reading', progress: 0, source: file, converted: false }
        set(({ items }) => ({ items: lost ? items.map((i) => (i.id === id ? added : i)) : [...items, added] }))
        queue(id)
      }
    },

    restore(files, urls) {
      get().items.forEach(discard)
      const items = files.map(({ id, name, path }): MediaItem => {
        const url = urls[path]
        const base = { id, name, path, progress: 0, source: url ?? '', converted: false }
        return url ? { ...base, status: 'reading' } : { ...base, status: 'error', missing: true, error: `Missing: ${path}` }
      })
      set({ items, selectedId: null })
      for (const { id, name, source, status } of items) {
        if (status !== 'reading') continue
        queue(id, async () => {
          // Still images are read whole; video and sound are read a piece at a time.
          if (isImageName(name)) update(id, { source: await (await fetch(source as string)).blob() })
        })
      }
    },

    select(id) {
      const item = find(id)
      if (item?.status !== 'ready' || useEditor.getState().busy) return
      set({ selectedId: id })
      void useEditor.getState().show(item)
    },

    remove(id) {
      const item = find(id)
      if (!item) return
      if (isOnTimeline(id)) return
      const selected = get().selectedId === id
      // The selected item is in use while it's being opened or exported.
      if (selected && useEditor.getState().busy) return
      if (useEditor.getState().item?.id === id) useEditor.getState().clear()
      // Undo must never bring back a clip whose file is gone.
      useTimeline.getState().forget(id)
      discard(item)
      set(({ items, selectedId }) => ({ items: items.filter((i) => i.id !== id), selectedId: selected ? null : selectedId }))
    },
  }
})

// A file that finishes loading may fill a hole in the picture being shown.
useLibrary.subscribe((state, previous) => {
  if (state.items === previous.items || useEditor.getState().mode !== 'sequence') return
  const arrived = state.items.some(
    (item) => item.status === 'ready' && previous.items.find((i) => i.id === item.id)?.status !== 'ready' && isOnTimeline(item.id),
  )
  if (arrived) useEditor.getState().showSequence()
})

export const isOnTimeline = (mediaId: string): boolean =>
  allClips(useTimeline.getState().history.present).some((clip) => clip.mediaId === mediaId)
