/** Masks: areas of the picture with their own adjustments. */
import { DEFAULT_MASK, MASK_LIMITS, MAX_MASKS, type Mask, makeMask } from '../../../model/grade'
import { type Clip, setMasks } from '../../../model/sequence'
import { useMaskChoice } from '../maskStore'
import { useTimeline } from '../timelineStore'

type Key = keyof typeof MASK_LIMITS

const CONTROLS: { key: Key; label: string; factor?: number; unit?: string; min?: number; max?: number }[] = [
  { key: 'x', label: 'Across', factor: 100, unit: '%', min: 0, max: 1 },
  { key: 'y', label: 'Down', factor: 100, unit: '%', min: 0, max: 1 },
  { key: 'width', label: 'Width', factor: 100, unit: '%', max: 1.5 },
  { key: 'height', label: 'Height', factor: 100, unit: '%', max: 1.5 },
  { key: 'rotation', label: 'Rotation', unit: '°' },
  { key: 'feather', label: 'Feather', factor: 100, unit: '%' },
  { key: 'exposure', label: 'Exposure', unit: ' EV' },
  { key: 'temperature', label: 'Temperature', factor: 100, unit: '%' },
  { key: 'tint', label: 'Tint', factor: 100, unit: '%' },
  { key: 'contrast', label: 'Contrast', factor: 100, unit: '%' },
  { key: 'saturation', label: 'Saturation', factor: 100, unit: '%' },
]

export function Masks({ clips }: { clips: Clip[] }) {
  const { rework, commitDraft } = useTimeline.getState()
  const choice = useMaskChoice((s) => s.index)
  const outline = useMaskChoice((s) => s.outline)
  const ids = clips.map((c) => c.id)
  const masks = clips[0].masks ?? []
  const index = Math.min(choice, masks.length - 1)
  const mask = masks[index]
  const show = (next: Mask[]) => rework((s) => setMasks(s, ids, next))
  const set = (next: Mask[]) => {
    show(next)
    commitDraft()
  }
  const change = (values: Partial<Mask>) => masks.map((m, i) => (i === index ? makeMask(values, m) : m))
  const add = (shape: Mask['shape']) => {
    set([...masks, makeMask({ shape })])
    useMaskChoice.setState({ index: masks.length, outline: true })
  }

  return (
    <fieldset>
      <legend>Masks</legend>
      <div className="row">
        <button onClick={() => add('ellipse')} disabled={masks.length >= MAX_MASKS}>
          Add ellipse
        </button>
        <button onClick={() => add('rectangle')} disabled={masks.length >= MAX_MASKS}>
          Add rectangle
        </button>
      </div>
      {mask && (
        <>
          <label>
            <span>Mask</span>
            <select aria-label="Mask" value={index} onChange={(event) => useMaskChoice.setState({ index: Number(event.target.value) })}>
              {masks.map((m, i) => (
                <option key={i} value={i}>
                  {i + 1}: {m.shape}
                </option>
              ))}
            </select>
          </label>
          {CONTROLS.map(({ key, label, factor = 1, unit = '', min = MASK_LIMITS[key][0], max = MASK_LIMITS[key][1] }) => (
            <label key={key}>
              <span>{label}</span>
              <input
                type="range"
                aria-label={`Mask ${label}`}
                min={min}
                max={max}
                step={key === 'rotation' ? 1 : 0.01}
                value={mask[key]}
                onChange={(event) => show(change({ [key]: Number(event.target.value) }))}
                onDoubleClick={() => set(change({ [key]: DEFAULT_MASK[key] }))}
                onPointerUp={commitDraft}
                onKeyUp={commitDraft}
                onBlur={commitDraft}
              />
              <output>
                {+(mask[key] * factor).toFixed(key === 'exposure' ? 2 : 0)}
                {unit}
              </output>
            </label>
          ))}
          <div className="row">
            <label className="check">
              <input type="checkbox" checked={mask.invert} onChange={(event) => set(change({ invert: event.target.checked }))} />
              Invert
            </label>
            <label className="check" title="Not blurred by background blur, for things that aren't people">
              <input type="checkbox" checked={mask.sharp} onChange={(event) => set(change({ sharp: event.target.checked }))} />
              Keep sharp
            </label>
            <label className="check">
              <input type="checkbox" checked={outline} onChange={(event) => useMaskChoice.setState({ outline: event.target.checked })} />
              Show outline
            </label>
          </div>
          <button onClick={() => set(masks.filter((_, i) => i !== index))}>Remove mask</button>
        </>
      )}
    </fieldset>
  )
}
