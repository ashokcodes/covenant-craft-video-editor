/** Keeps a recovery copy of unsaved work, and offers it back after a crash. */
import { create } from 'zustand'
import { type OpenedProject, parseProject, serializeProject } from '../../model/project'
import { useEditor } from './editorStore'
import { loadProject, projectMedia, useProject } from './projectStore'
import { useTimeline } from './timelineStore'

const INTERVAL_MS = 15_000

interface Recovery {
  /** Unsaved work from last time, waiting for the user to decide. */
  found: boolean
  restore: () => Promise<void>
  discard: () => Promise<void>
}

/** What the recovery copy on disk holds. */
let written: string | null = null

export const useRecovery = create<Recovery>()((set) => ({
  found: false,

  async restore() {
    try {
      const recovered: (Omit<OpenedProject, 'path'> & { path: string | null }) | null = await window.api.restoreAutosave()
      if (recovered) {
        const project = parseProject(recovered.content)
        loadProject(project.sequence, project.media, recovered.files)
        // It counts as unsaved until it has been saved somewhere.
        useProject.getState().markRecovered(recovered.path)
        useEditor.setState({ status: 'Unsaved work restored. Save it to keep it.' })
      }
    } catch (error) {
      useEditor.setState({ status: `Couldn't restore: ${(error as Error).message}` })
    }
    set({ found: false })
  },

  async discard() {
    await window.api.clearAutosave()
    set({ found: false })
  },
}))

async function tick(): Promise<void> {
  // The old copy mustn't be replaced before the user has decided about it.
  if (useRecovery.getState().found || !useProject.getState().dirty) return
  const content = serializeProject(useTimeline.getState().history.present, projectMedia())
  if (content === written) return
  await window.api.writeAutosave(content)
  written = content
}

/** Call once. */
export async function startAutosave(interval = INTERVAL_MS): Promise<void> {
  useRecovery.setState({ found: await window.api.hasAutosave() })
  useProject.subscribe((state, previous) => {
    if (state.dirty || !previous.dirty || useRecovery.getState().found) return
    // Saved, or back to how it was: there is nothing left to recover.
    written = null
    void window.api.clearAutosave()
  })
  setInterval(() => void tick().catch((error: Error) => useEditor.setState({ status: `Autosave failed: ${error.message}` })), interval)
}
