import { useEffect, useRef, useState } from 'react'
import { type Check, runSystemCheck } from './systemCheck'

export function SystemCheckDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [checks, setChecks] = useState<Check[] | null>(null)
  const { electron, chrome, node } = window.api.versions

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal()
    void runSystemCheck().then(setChecks)
  }, [])

  return (
    <dialog ref={dialog} onClose={onClose}>
      <h2>System check</h2>
      <p>
        Electron {electron} · Chromium {chrome} · Node {node}
      </p>
      {checks ? (
        <table>
          <tbody>
            {checks.map((check) => (
              <tr key={check.label}>
                <td className={check.ok ? 'ok' : 'fail'}>{check.ok ? '✔' : '✘'}</td>
                <th scope="row">{check.label}</th>
                <td>{check.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>Checking…</p>
      )}
      <form method="dialog">
        <button>Close</button>
      </form>
    </dialog>
  )
}
