import { useEffect, useRef } from 'react'

const GROUPS: [string, [string, string][]][] = [
  [
    'Project',
    [
      ['Ctrl+N', 'New project'],
      ['Ctrl+O', 'Open project'],
      ['Ctrl+S / Ctrl+Shift+S', 'Save / save as'],
      ['Ctrl+I', 'Import media'],
      ['Ctrl+E', 'Export'],
    ],
  ],
  [
    'Playback',
    [
      ['Space', 'Play or pause'],
      ['J / K / L', 'Reverse, stop, forward (press again to go faster)'],
      ['K + J or L', 'Step one frame'],
      ['← / →', 'Step one frame (with Shift, ten)'],
      ['↑ / ↓', 'Previous or next cut'],
      ['Home / End', 'Start or end'],
    ],
  ],
  [
    'Editing',
    [
      ['V / C', 'Select or cut tool'],
      ['S', 'Snapping on or off'],
      ['Ctrl+K', 'Split at the playhead'],
      ['Delete / Shift+Delete', 'Delete / ripple delete'],
      ['Ctrl+T', 'Add a title'],
      ['Ctrl+D', 'Cross dissolve'],
      ['Ctrl+Z / Ctrl+Y', 'Undo / redo'],
      ['+ / − / \\', 'Zoom in, out, fit'],
      ['Esc', 'Deselect, or cancel a drag'],
    ],
  ],
]

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    if (!dialog.current!.open) dialog.current!.showModal()
  }, [])

  return (
    <dialog ref={dialog} className="shortcuts" aria-label="Keyboard shortcuts" onClose={onClose}>
      <h2>Keyboard shortcuts</h2>
      {GROUPS.map(([title, rows]) => (
        <table key={title}>
          <caption>{title}</caption>
          <tbody>
            {rows.map(([keys, what]) => (
              <tr key={keys}>
                <th scope="row">
                  <kbd>{keys}</kbd>
                </th>
                <td>{what}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
      <form method="dialog">
        <button>Close</button>
      </form>
    </dialog>
  )
}
