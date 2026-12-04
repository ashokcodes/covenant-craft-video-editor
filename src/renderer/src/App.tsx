import type { DockviewApi } from 'dockview-react'
import { useEffect, useRef, useState } from 'react'
import { useRecovery } from './autosave'
import { useEditor } from './editorStore'
import { ShortcutsDialog } from './ShortcutsDialog'
import { ExportDialog } from './ExportDialog'
import { useExport } from './exportStore'
import { useProject } from './projectStore'
import { FILE_INPUT_ID, openFileDialog } from './fileDialog'
import { useFileDrop } from './useFileDrop'
import { useShortcuts } from './useShortcuts'
import { useTimeline } from './timelineStore'
import { useLibrary } from './libraryStore'
import { ACCEPTED_FILES } from '../../model/media'
import { PANELS, PANEL_IDS, type PanelId, addPanel, buildDefaultLayout } from './layout'
import { type Menu, MenuBar } from './MenuBar'
import { SystemCheckDialog } from './SystemCheckDialog'
import { Workspace } from './Workspace'

export function App() {
  const dock = useRef<DockviewApi | null>(null)
  const [openPanels, setOpenPanels] = useState<PanelId[]>([])
  const [showCheck, setShowCheck] = useState(false)
  const exporting = useExport((s) => s.open)
  const canUndo = useTimeline((s) => s.history.past.length > 0)
  const canRedo = useTimeline((s) => s.history.future.length > 0)
  const selected = useTimeline((s) => s.selection.length > 0)
  const status = useEditor((s) => s.status)
  const dragging = useFileDrop((files) => useLibrary.getState().importFiles(files))

  const [showShortcuts, setShowShortcuts] = useState(false)
  const recovery = useRecovery((s) => s.found)

  useShortcuts()

  useEffect(() => {
    const help = (event: KeyboardEvent) => event.key === 'F1' && setShowShortcuts(true)
    window.addEventListener('keydown', help)
    return () => window.removeEventListener('keydown', help)
  }, [])

  const togglePanel = (id: PanelId) => {
    const api = dock.current
    if (!api) return
    const panel = api.getPanel(id)
    if (panel) api.removePanel(panel)
    else addPanel(api, id)
  }

  const menus: Menu[] = [
    {
      label: 'File',
      items: [
        { label: 'New project', shortcut: 'Ctrl+N', onSelect: () => void useProject.getState().startNew() },
        { label: 'Open project…', shortcut: 'Ctrl+O', onSelect: () => void useProject.getState().open() },
        { label: 'Save', shortcut: 'Ctrl+S', onSelect: () => void useProject.getState().save() },
        { label: 'Save as…', shortcut: 'Ctrl+Shift+S', onSelect: () => void useProject.getState().save(true) },
        { label: 'Import media…', shortcut: 'Ctrl+I', onSelect: openFileDialog },
        { label: 'Exit', onSelect: () => window.close() },
      ],
    },
    {
      label: 'Edit',
      items: [
        { label: 'Undo', shortcut: 'Ctrl+Z', disabled: !canUndo, onSelect: () => useTimeline.getState().undo() },
        { label: 'Redo', shortcut: 'Ctrl+Y', disabled: !canRedo, onSelect: () => useTimeline.getState().redo() },
        { label: 'Split at playhead', shortcut: 'Ctrl+K', onSelect: () => useTimeline.getState().split() },
        { label: 'Add title at playhead', shortcut: 'Ctrl+T', onSelect: () => useTimeline.getState().title() },
        { label: 'Cross dissolve', shortcut: 'Ctrl+D', disabled: !selected, onSelect: () => useTimeline.getState().dissolve() },
        { label: 'Delete', shortcut: 'Delete', disabled: !selected, onSelect: () => useTimeline.getState().remove(false) },
        { label: 'Ripple delete', shortcut: 'Shift+Delete', disabled: !selected, onSelect: () => useTimeline.getState().remove(true) },
      ],
    },
    {
      label: 'View',
      items: [
        ...PANEL_IDS.map((id) => ({ label: PANELS[id], checked: openPanels.includes(id), onSelect: () => togglePanel(id) })),
        { label: 'Reset layout', onSelect: () => dock.current && buildDefaultLayout(dock.current) },
        { label: 'System check…', onSelect: () => setShowCheck(true) },
      ],
    },
    {
      label: 'Export',
      items: [
        { label: 'Export timeline…', shortcut: 'Ctrl+E', onSelect: () => useExport.getState().show() },
      ],
    },
    {
      label: 'Help',
      items: [{ label: 'Keyboard shortcuts', shortcut: 'F1', onSelect: () => setShowShortcuts(true) }],
    },
  ]

  return (
    <div className="app">
      <MenuBar menus={menus} />
      {recovery && (
        <div className="recovery" role="alert">
          <span>Unsaved work from last time was found.</span>
          <button onClick={() => void useRecovery.getState().restore()}>Restore it</button>
          <button onClick={() => void useRecovery.getState().discard()}>Discard</button>
        </div>
      )}
      <Workspace onReady={(api) => (dock.current = api)} onPanelsChange={setOpenPanels} />
      <footer role="status">{status}</footer>
      <input
        id={FILE_INPUT_ID}
        type="file"
        hidden
        multiple
        accept={ACCEPTED_FILES}
        onChange={(event) => {
          useLibrary.getState().importFiles(event.target.files ?? [])
          // Cleared so that choosing the same file again still fires.
          event.target.value = ''
        }}
      />
      {dragging && <div className="drop-overlay">Drop files to import</div>}
      {showCheck && <SystemCheckDialog onClose={() => setShowCheck(false)} />}
      {exporting && <ExportDialog />}
      {showShortcuts && <ShortcutsDialog onClose={() => setShowShortcuts(false)} />}
    </div>
  )
}
