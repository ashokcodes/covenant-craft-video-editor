import { useEffect, useRef, useState } from 'react'

/** Accepts files dropped anywhere on the window. Returns true while files are being dragged over it. */
export function useFileDrop(onFiles: (files: File[]) => void): boolean {
  const [dragging, setDragging] = useState(false)
  const handler = useRef(onFiles)
  handler.current = onFiles

  useEffect(() => {
    // Dragging panel tabs also fires these events, so only react to files.
    const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files') ?? false
    let depth = 0
    const listeners = {
      dragenter: (event: DragEvent) => {
        if (!hasFiles(event)) return
        event.preventDefault()
        depth++
        setDragging(true)
      },
      dragover: (event: DragEvent) => {
        if (!hasFiles(event)) return
        event.preventDefault()
        event.stopPropagation()
        event.dataTransfer!.dropEffect = 'copy'
      },
      dragleave: (event: DragEvent) => {
        if (!hasFiles(event)) return
        if (--depth <= 0) setDragging(false)
      },
      drop: (event: DragEvent) => {
        if (!hasFiles(event)) return
        event.preventDefault()
        event.stopPropagation()
        depth = 0
        setDragging(false)
        handler.current([...event.dataTransfer!.files])
      },
    }
    // Capture phase, so the docking library can't swallow file drops.
    const entries = Object.entries(listeners) as [keyof typeof listeners, (event: DragEvent) => void][]
    for (const [type, listener] of entries) window.addEventListener(type, listener, true)
    return () => entries.forEach(([type, listener]) => window.removeEventListener(type, listener, true))
  }, [])

  return dragging
}
