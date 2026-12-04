/** Which project is open, and whether it has changes that aren't saved. */
import { create } from 'zustand'
import { type OpenedProject, type ProjectMedia, parseProject, serializeProject } from '../../model/project'
import { type Sequence, emptySequence } from '../../model/sequence'
import { useEditor } from './editorStore'
import { useLibrary } from './libraryStore'
import { useTimeline } from './timelineStore'

interface ProjectState {
  path: string | null
  dirty: boolean
  /** The file name without its extension. */
  name: () => string
  startNew: () => Promise<void>
  open: () => Promise<void>
  /** Treats what is loaded as unsaved work belonging to a file, if any. */
  markRecovered: (path: string | null) => void
  /** Resolves to true once saved. */
  save: (saveAs?: boolean) => Promise<boolean>
}

export const projectMedia = (): ProjectMedia[] =>
  useLibrary
    .getState()
    .items.filter((i) => i.path)
    .map(({ id, name, path }) => ({ id, name, path }))

/** What was last saved or loaded. Undoing back to it counts as having no changes. */
let saved: { sequence: Sequence; media: string } | null = null

const isDirty = () =>
  saved !== null &&
  (useTimeline.getState().history.present !== saved.sequence || JSON.stringify(projectMedia()) !== saved.media)

function markSaved(): void {
  saved = { sequence: useTimeline.getState().history.present, media: JSON.stringify(projectMedia()) }
  useProject.setState({ dirty: false })
}

/** Replaces everything that belongs to a project. */
export function loadProject(sequence: Sequence, files: ProjectMedia[], urls: Record<string, string>): void {
  useEditor.getState().clear()
  useTimeline.getState().reset(sequence)
  useLibrary.getState().restore(files, urls)
  useTimeline.getState().fit()
}

async function mayDiscard(): Promise<boolean> {
  if (useEditor.getState().busy) return false
  return !useProject.getState().dirty || window.api.confirmDiscard()
}

const report = (what: string, error: unknown) =>
  useEditor.setState({ status: `${what}: ${(error as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}` })

export const useProject = create<ProjectState>()((set, get) => ({
  path: null,
  dirty: false,

  name: () => get().path?.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') ?? 'Untitled',

  async startNew() {
    if (!(await mayDiscard())) return
    await window.api.newProject()
    loadProject(emptySequence(), [], {})
    set({ path: null })
    markSaved()
  },

  async open() {
    if (!(await mayDiscard())) return
    let opened: OpenedProject | null
    try {
      opened = await window.api.openProject()
      if (!opened) return
      const project = parseProject(opened.content)
      loadProject(project.sequence, project.media, opened.files)
    } catch (error) {
      return report("Couldn't open the project", error)
    }
    set({ path: opened.path })
    markSaved()
    const missing = useLibrary.getState().items.filter((i) => i.missing).length
    useEditor.setState({
      status: `Opened ${get().name()}${missing ? `. ${missing} file(s) are missing: import them again to relink.` : ''}`,
    })
  },

  markRecovered(path) {
    // Nothing matches this, so it stays unsaved until a real save.
    saved = { sequence: emptySequence(), media: '' }
    set({ path, dirty: true })
  },

  async save(saveAs = false) {
    useTimeline.getState().commitDraft()
    const sequence = useTimeline.getState().history.present
    const files = projectMedia()
    try {
      const path = await window.api.saveProject(serializeProject(sequence, files), saveAs)
      if (!path) return false
      // Edits made while the dialog was open are still unsaved.
      saved = { sequence, media: JSON.stringify(files) }
      set({ path, dirty: isDirty() })
      useEditor.setState({ status: `Saved ${path}` })
      return true
    } catch (error) {
      report("Couldn't save the project", error)
      return false
    }
  },
}))

/** Keeps the dirty flag, window title and close warning up to date. Call once. */
export function watchProject(): void {
  markSaved()
  const refresh = () => {
    const dirty = isDirty()
    if (dirty !== useProject.getState().dirty) useProject.setState({ dirty })
  }
  useTimeline.subscribe((state, previous) => state.history !== previous.history && refresh())
  useLibrary.subscribe((state, previous) => state.items !== previous.items && refresh())
  const title = () => {
    const { dirty, name } = useProject.getState()
    document.title = `${dirty ? '• ' : ''}${name()} – Covenant Craft Video Editor`
  }
  useProject.subscribe(title)
  title()
  window.addEventListener('beforeunload', (event) => {
    if (useProject.getState().dirty) event.preventDefault()
  })
}
