import { useEffect, useRef, useState } from 'react'
import { type SizeChoice, exportSize } from '../../model/export'
import { sequenceEnd } from '../../model/sequence'
import { formatTime } from '../../model/time'
import { useExport } from './exportStore'
import { useTimeline } from './timelineStore'

const CHOICES: [SizeChoice, string][] = [
  ['timeline', 'Same as timeline'],
  ['720p', '720p'],
  ['1080p', '1080p'],
  ['4k', '4K'],
]

export function ExportDialog() {
  const dialog = useRef<HTMLDialogElement>(null)
  const sequence = useTimeline((s) => s.history.present)
  const { running, progress, startedAt, message, failed, start, cancel, hide } = useExport()
  const [choice, setChoice] = useState<SizeChoice>('timeline')

  useEffect(() => {
    if (!dialog.current!.open) dialog.current!.showModal()
  }, [])

  const elapsed = (performance.now() - startedAt) / 1000
  const left = progress > 0.02 ? Math.ceil((elapsed / progress) * (1 - progress)) : null

  return (
    <dialog
      ref={dialog}
      className="export"
      aria-label="Export"
      // Escape closes the dialog, except while there is work to lose.
      onKeyDown={(event) => running && event.key === 'Escape' && event.preventDefault()}
      onClose={() => (useExport.getState().running ? dialog.current!.showModal() : hide())}
    >
      <h2>Export MP4</h2>
      <p>
        {formatTime(sequenceEnd(sequence))} at {+sequence.fps.toFixed(3)} fps, H.264 video and AAC sound.
      </p>
      <label>
        Size{' '}
        <select value={choice} disabled={running} onChange={(event) => setChoice(event.target.value as SizeChoice)}>
          {CHOICES.map(([value, label]) => {
            const { width, height } = exportSize(sequence, value)
            return (
              <option key={value} value={value}>
                {label} ({width} × {height})
              </option>
            )
          })}
        </select>
      </label>
      {running && (
        <p>
          <progress value={progress} aria-label="Export progress" />
          {Math.floor(progress * 100)}%{left !== null && ` · about ${left} s left`}
        </p>
      )}
      {message && <p className={`outcome ${failed ? 'fail' : ''}`}>{message}</p>}
      <div className="buttons">
        {running ? (
          <button onClick={cancel}>Cancel export</button>
        ) : (
          <>
            <button onClick={() => void start(choice)}>Export…</button>
            <button onClick={hide}>Close</button>
          </>
        )}
      </div>
    </dialog>
  )
}
