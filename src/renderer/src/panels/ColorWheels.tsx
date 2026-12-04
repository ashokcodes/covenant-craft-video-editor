/** Lift, gamma and gain wheels. Drag the dot to push a colour; double-click to centre it. */
import type { Clip, ClipProps } from '../../../model/sequence'
import { useTimeline } from '../timelineStore'

const WHEELS = [
  { key: 'lift', label: 'Lift', hint: 'Shadows' },
  { key: 'gamma', label: 'Gamma', hint: 'Midtones' },
  { key: 'gain', label: 'Gain', hint: 'Highlights' },
] as const

function Wheel({ wheel, clips }: { wheel: (typeof WHEELS)[number]; clips: Clip[] }) {
  const { adjust, commitDraft } = useTimeline.getState()
  const ids = clips.map((c) => c.id)
  const { key, label, hint } = wheel
  const hueKey = `${key}Hue` as keyof ClipProps
  const amountKey = `${key}Amount` as keyof ClipProps
  const levelKey = `${key}Level` as keyof ClipProps
  const props = clips[0].props
  const angle = (props[hueKey] * Math.PI) / 180
  const reach = props[amountKey]

  const move = (event: React.PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const x = ((event.clientX - box.left) / box.width) * 2 - 1
    const y = 1 - ((event.clientY - box.top) / box.height) * 2
    const hue = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360
    adjust(ids, { [hueKey]: hue, [amountKey]: Math.min(1, Math.hypot(x, y)) })
  }

  return (
    <div className="wheel">
      <span title={hint}>{label}</span>
      <div
        className="disc"
        role="slider"
        tabIndex={0}
        aria-label={`${label} colour`}
        aria-valuenow={Math.round(reach * 100)}
        aria-valuetext={`${Math.round(props[hueKey])} degrees, ${Math.round(reach * 100)}%`}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId)
          move(event)
        }}
        onPointerMove={(event) => event.buttons === 1 && move(event)}
        onPointerUp={commitDraft}
        onDoubleClick={() => {
          adjust(ids, { [amountKey]: 0 })
          commitDraft()
        }}
        onKeyDown={(event) => {
          const turn = event.key === 'ArrowLeft' ? 5 : event.key === 'ArrowRight' ? -5 : 0
          const push = event.key === 'ArrowUp' ? 0.02 : event.key === 'ArrowDown' ? -0.02 : 0
          if (!turn && !push) return
          event.preventDefault()
          event.stopPropagation()
          adjust(ids, { [hueKey]: (props[hueKey] + turn + 360) % 360, [amountKey]: reach + push })
        }}
        onKeyUp={commitDraft}
      >
        <i style={{ left: `${50 + 50 * reach * Math.cos(angle)}%`, top: `${50 - 50 * reach * Math.sin(angle)}%` }} />
      </div>
      <input
        type="range"
        aria-label={`${label} level`}
        min={-1}
        max={1}
        step={0.01}
        value={props[levelKey]}
        onChange={(event) => adjust(ids, { [levelKey]: Number(event.target.value) })}
        onPointerUp={commitDraft}
        onKeyUp={commitDraft}
        onBlur={commitDraft}
      />
      <output>{Math.round(props[levelKey] * 100)}%</output>
    </div>
  )
}

export function ColorWheels({ clips }: { clips: Clip[] }) {
  const { adjust, commitDraft } = useTimeline.getState()
  const reset = () => {
    adjust(
      clips.map((c) => c.id),
      Object.fromEntries(WHEELS.flatMap(({ key }) => [[`${key}Amount`, 0], [`${key}Level`, 0], [`${key}Hue`, 0]])),
    )
    commitDraft()
  }
  return (
    <fieldset>
      <legend>Color wheels</legend>
      <div className="wheels">
        {WHEELS.map((wheel) => (
          <Wheel key={wheel.key} wheel={wheel} clips={clips} />
        ))}
      </div>
      <button onClick={reset}>Reset wheels</button>
    </fieldset>
  )
}
