/** Exporting the timeline, in a worker of its own so that cancelling is just stopping it. */
import { create } from 'zustand'
import { type SizeChoice, exportSize } from '../../model/export'
import { allClips, sequenceEnd } from '../../model/sequence'
import { useEditor } from './editorStore'
import { useLibrary } from './libraryStore'
import { MediaClient } from './mediaClient'
import { useProject } from './projectStore'
import { sequenceMedia, unreadyMedia } from './sequenceMedia'
import { useTimeline } from './timelineStore'

interface ExportState {
  open: boolean
  running: boolean
  progress: number
  startedAt: number
  /** The outcome of the last run. */
  message: string
  failed: boolean
  show: () => void
  hide: () => void
  start: (choice: SizeChoice) => Promise<void>
  cancel: () => void
}

let client: MediaClient | null = null
let cancelled = false
/** The export whose sound is being encoded, after the rendering is done. */
let finishing: number | null = null

export const useExport = create<ExportState>()((set, get) => ({
  open: false,
  running: false,
  progress: 0,
  startedAt: 0,
  message: '',
  failed: false,

  show() {
    useEditor.getState().pause()
    useTimeline.getState().commitDraft()
    if (sequenceEnd(useTimeline.getState().history.present) === 0) {
      return useEditor.setState({ status: 'Add something to the timeline before exporting.' })
    }
    set({ open: true, message: '', failed: false, progress: 0 })
  },

  hide() {
    if (!get().running) set({ open: false })
  },

  async start(choice) {
    if (get().running) return
    const sequence = useTimeline.getState().history.present
    const items = useLibrary.getState().items
    const missing = unreadyMedia(allClips(sequence), items)
    if (missing.length) return set({ failed: true, message: `These files aren't ready: ${missing.join(', ')}` })

    cancelled = false
    set({ running: true, progress: 0, message: '', failed: false, startedAt: performance.now() })
    let token: number | null = null
    try {
      const target = await window.api.beginExport(`${useProject.getState().name()}.mp4`)
      if (!target) return
      token = target.token
      set({ startedAt: performance.now() })
      client = new MediaClient()
      await client.call('setSequence', { sequence, media: sequenceMedia(items) })
      const size = exportSize(sequence, choice)
      const result = await client.call(
        'export',
        size,
        (progress) => set({ progress }),
        (data, position) => window.api.writeExport(target.token, data, position),
      )
      if (result.encodeAudioLater) {
        finishing = token
        set({ progress: 1, message: 'Finishing the sound…' })
      }
      await window.api.endExport(token, true, result.encodeAudioLater)
      token = null
      const seconds = (result.elapsedMs / 1000).toFixed(1)
      set({
        progress: 1,
        message:
          `Saved ${target.path}\n${size.width} × ${size.height}, ${result.videoFrames} frames in ${seconds} s, ` +
          `${result.hardware ? 'hardware' : 'software'} H.264${result.hasAudio ? ' with AAC sound' : ', no sound'}.`,
      })
    } catch (error) {
      set({ failed: !cancelled, message: cancelled ? 'Export cancelled.' : `Export failed: ${(error as Error).message}` })
    } finally {
      client?.dispose()
      client = null
      finishing = null
      if (token !== null) await window.api.endExport(token, false)
      set({ running: false })
      if (get().message) useEditor.setState({ status: get().message.replace('\n', ' · ') })
    }
  },

  cancel() {
    if (!client) return
    cancelled = true
    client.dispose()
    if (finishing !== null) void window.api.endExport(finishing, false)
  },
}))
