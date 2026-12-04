/** The curve editor. Click to add a point, drag to move it, double-click to remove it. */
import { useRef, useState } from 'react'
import { CURVE_CHANNELS, type CurveChannel, MAX_POINTS, type Point, curveValue, hueValue } from '../../../model/grade'
import { type Clip, setCurve } from '../../../model/sequence'
import { useTimeline } from '../timelineStore'

const NAMES: Record<CurveChannel, string> = { master: 'RGB', red: 'Red', green: 'Green', blue: 'Blue', hueSat: 'Hue vs saturation' }
const ENDS: Point[] = [
  [0, 0],
  [1, 1],
]

export function Curves({ clips }: { clips: Clip[] }) {
  const { rework, commitDraft } = useTimeline.getState()
  const [channel, setChannel] = useState<CurveChannel>('master')
  /** The points being dragged, which may pass through shapes that are not stored, such as a straight line. */
  const [live, setLive] = useState<{ points: Point[]; index: number } | null>(null)
  const graph = useRef<SVGSVGElement>(null)
  const ids = clips.map((c) => c.id)
  const hue = channel === 'hueSat'
  const points: Point[] = live?.points ?? clips[0].curves?.[channel] ?? (hue ? [] : ENDS)

  const at = (event: React.PointerEvent | React.MouseEvent): Point => {
    const box = graph.current!.getBoundingClientRect()
    const clamp = (v: number) => Math.min(1, Math.max(0, v))
    return [clamp((event.clientX - box.left) / box.width), clamp(1 - (event.clientY - box.top) / box.height)]
  }
  const show = (next: Point[]) => rework((s) => setCurve(s, ids, channel, next))
  const near = ([x, y]: Point) => points.findIndex((p) => Math.hypot(p[0] - x, p[1] - y) < 0.05)

  const down = (event: React.PointerEvent) => {
    if (event.button !== 0) return
    const target = at(event)
    let next = points
    let index = near(target)
    if (index < 0) {
      if (points.length >= MAX_POINTS) return
      next = [...points, target].sort((a, b) => a[0] - b[0])
      index = next.indexOf(target)
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    setLive({ points: next, index })
    show(next)
  }
  const move = (event: React.PointerEvent) => {
    if (!live) return
    let [x, y] = at(event)
    // A point stays between its neighbours.
    const before = live.points[live.index - 1]
    const after = live.points[live.index + 1]
    x = Math.min(after ? after[0] - 0.01 : 1, Math.max(before ? before[0] + 0.01 : 0, x))
    const next = live.points.map((p, i): Point => (i === live.index ? [x, y] : p))
    setLive({ points: next, index: live.index })
    show(next)
  }
  const up = () => {
    setLive(null)
    commitDraft()
  }
  const remove = (event: React.MouseEvent) => {
    const index = near(at(event))
    if (index < 0) return
    show(points.filter((_, i) => i !== index))
    commitDraft()
  }

  const line = Array.from({ length: 101 }, (_, i) => {
    const x = i / 100
    return `${x * 100},${100 - 100 * (hue ? hueValue(points, x % 1) : curveValue(points, x))}`
  }).join(' ')

  return (
    <fieldset>
      <legend>Curves</legend>
      <label>
        <span>Curve</span>
        <select aria-label="Curve" value={channel} onChange={(event) => setChannel(event.target.value as CurveChannel)}>
          {CURVE_CHANNELS.map((c) => (
            <option key={c} value={c}>
              {NAMES[c]}
              {clips[0].curves?.[c] ? ' •' : ''}
            </option>
          ))}
        </select>
      </label>
      <svg
        ref={graph}
        className={`curve ${channel}`}
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        role="img"
        aria-label={`${NAMES[channel]} curve`}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onDoubleClick={remove}
      >
        {[25, 50, 75].map((v) => (
          <path key={v} className="grid" d={`M${v} 0V100M0 ${v}H100`} />
        ))}
        <path className="grid" d={hue ? 'M0 50H100' : 'M0 100L100 0'} />
        <polyline points={line} />
        {points.map(([x, y], i) => (
          <path key={i} className="point" d={`M${x * 100} ${100 - y * 100}h0`} />
        ))}
      </svg>
      <button
        onClick={() => {
          show([])
          commitDraft()
        }}
      >
        Reset curve
      </button>
    </fieldset>
  )
}
