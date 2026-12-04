import { useEffect } from 'react'
import { useEditor } from './editorStore'
import { useExport } from './exportStore'
import { useProject } from './projectStore'
import { openFileDialog } from './fileDialog'
import { jumpToEdit } from './seek'
import { useTimeline } from './timelineStore'

export function useShortcuts(): void {
  useEffect(() => {
    // While K is held, J and L step single frames.
    let kHeld = false
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as Element
      if (document.querySelector('dialog[open]') || target.closest('.menubar')) return
      const editor = useEditor.getState()
      const key = event.key.toLowerCase()
      const timeline = useTimeline.getState()
      // Typing belongs to whatever has focus.
      const inField = target.closest('input:not([type=range]), textarea') !== null

      if (event.ctrlKey) {
        const project = useProject.getState()
        if (key === 'n') void project.startNew()
        else if (key === 'o') void project.open()
        else if (key === 's') void project.save(event.shiftKey)
        else if (key === 'i') openFileDialog()
        else if (key === 'e') useExport.getState().show()
        // Text fields have their own undo.
        else if (inField) return
        else if (key === 'z' && !event.shiftKey) timeline.undo()
        else if (key === 'y' || key === 'z') timeline.redo()
        else if (key === 'k') timeline.split()
        else if (key === 't') timeline.title()
        else if (key === 'd') timeline.dissolve()
        else return
      } else if (event.altKey || event.metaKey || inField) {
        return
      } else if ((key === 'delete' || key === 'backspace') && !target.closest('.bin')) {
        timeline.remove(event.shiftKey)
      } else if (key === 'v' || key === 'c') {
        useTimeline.setState({ tool: key === 'v' ? 'select' : 'cut' })
      } else if (key === 's') {
        useTimeline.setState({ snapping: !timeline.snapping })
      } else if (key === '=' || key === '+') {
        timeline.zoom(1.5)
      } else if (key === '-') {
        timeline.zoom(1 / 1.5)
      } else if (key === '\\') {
        timeline.fit()
      } else if (key === 'arrowup' || key === 'arrowdown') {
        jumpToEdit(key === 'arrowup' ? -1 : 1)
      } else if (key === 'escape') {
        timeline.select(null)
      } else if (key === ' ') {
        if (!event.repeat) editor.togglePlay()
      } else if (key === 'k') {
        kHeld = true
        editor.pause()
      } else if (key === 'j' || key === 'l') {
        const direction = key === 'j' ? -1 : 1
        if (kHeld) editor.step(direction)
        else if (!event.repeat) editor.shuttle(direction)
      } else if ((key === 'arrowleft' || key === 'arrowright') && !target.closest('input, [role=tab]')) {
        editor.step((key === 'arrowleft' ? -1 : 1) * (event.shiftKey ? 10 : 1))
      } else if ((key === 'home' || key === 'end') && !target.closest('input, [role=tab]') && editor.info) {
        const atEnd = key === 'end'
        if (editor.info.hasVideo) void editor.showFrame(atEnd ? editor.info.frameCount - 1 : 0)
        else editor.seek(atEnd ? editor.info.durationUs : 0)
      } else {
        return
      }
      // Stops Space from also pressing whichever button has focus.
      event.preventDefault()
    }
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === 'k') kHeld = false
      if (event.key === ' ' && !(event.target as Element).closest('.menubar, dialog')) event.preventDefault()
    }
    const onBlur = () => (kHeld = false)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [])
}
