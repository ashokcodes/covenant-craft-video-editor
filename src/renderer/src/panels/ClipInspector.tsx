/** Controls for how the selected clips look and sound. */
import { parseCube } from '../../../model/lut'
import { type Clip, type ClipProps, DEFAULT_PROPS, type Sequence, addLut, setLut } from '../../../model/sequence'
import { useEditor } from '../editorStore'
import { useTimeline } from '../timelineStore'
import { ColorWheels } from './ColorWheels'
import { Curves } from './Curves'
import { Masks } from './Masks'

interface Control {
  key: keyof ClipProps
  label: string
  min: number
  max: number
  step: number
  /** Multiplies the stored value for display. */
  factor?: number
  unit?: string
  /** Decimal places shown. */
  digits?: number
}

const PERCENT = { factor: 100, unit: '%' }
const SECONDS = { factor: 1e-6, unit: ' s' }

const seconds = (key: 'fadeIn' | 'fadeOut' | 'dissolve', label: string): Control => ({
  key,
  label,
  min: 0,
  max: 5_000_000,
  step: 100_000,
  ...SECONDS,
})

const amount = (key: keyof ClipProps, label: string, min = -1): Control => ({ key, label, min, max: 1, step: 0.01, ...PERCENT })

function groups(sequence: Sequence) {
  const { width, height } = sequence
  return {
    video: [
      {
        title: 'Transform',
        controls: [
          { key: 'x', label: 'Position X', min: -width, max: width, step: 1 },
          { key: 'y', label: 'Position Y', min: -height, max: height, step: 1 },
          { key: 'scale', label: 'Scale', min: 0.05, max: 3, step: 0.01, ...PERCENT },
          { key: 'opacity', label: 'Opacity', min: 0, max: 1, step: 0.01, ...PERCENT },
        ] as Control[],
      },
      {
        title: 'Color',
        controls: [
          { key: 'exposure', label: 'Exposure', min: -4, max: 4, step: 0.05, digits: 2, unit: ' EV' },
          amount('temperature', 'Temperature'),
          amount('tint', 'Tint'),
          amount('highlights', 'Highlights'),
          amount('shadows', 'Shadows'),
          amount('whites', 'Whites'),
          amount('blacks', 'Blacks'),
          { key: 'brightness', label: 'Brightness', min: -1, max: 1, step: 0.01, ...PERCENT },
          { key: 'contrast', label: 'Contrast', min: 0, max: 2, step: 0.01, ...PERCENT },
          { key: 'saturation', label: 'Saturation', min: 0, max: 2, step: 0.01, ...PERCENT },
        ] as Control[],
      },
      {
        title: 'Background blur',
        controls: [
          amount('blur', 'Amount', 0),
          amount('blurSoftness', 'Edge softness', 0),
          amount('blurShift', 'Edge shift'),
          amount('blurBloom', 'Bright discs', 0),
          amount('blurSmoothing', 'Steadiness', 0),
        ] as Control[],
      },
      {
        title: 'Film grain',
        controls: [
          amount('grain', 'Amount', 0),
          { key: 'grainSize', label: 'Size', min: 0.5, max: 6, step: 0.1, digits: 1, unit: ' px' },
          amount('grainRoughness', 'Roughness', 0),
          amount('grainColor', 'Color', 0),
        ] as Control[],
      },
      {
        title: 'Transitions',
        controls: [seconds('fadeIn', 'Fade in'), seconds('fadeOut', 'Fade out'), seconds('dissolve', 'Cross dissolve')],
      },
    ],
    audio: [
      {
        title: 'Audio',
        controls: [
          { key: 'volume', label: 'Volume', min: 0, max: 2, step: 0.01, ...PERCENT } as Control,
          seconds('fadeIn', 'Fade in'),
          seconds('fadeOut', 'Fade out'),
          seconds('dissolve', 'Crossfade'),
        ],
      },
    ],
  }
}

function Group({ title, controls, clips }: { title: string; controls: Control[]; clips: Clip[] }) {
  const { adjust, commitDraft } = useTimeline.getState()
  const ids = clips.map((c) => c.id)
  const reset = () => {
    adjust(ids, Object.fromEntries(controls.map((c) => [c.key, DEFAULT_PROPS[c.key]])))
    commitDraft()
  }
  return (
    <fieldset>
      <legend>{title}</legend>
      {controls.map(({ key, label, min, max, step, factor = 1, unit = '', digits = factor === 1 ? 0 : 1 }) => {
        const value = clips[0].props[key]
        const text = `${+(value * factor).toFixed(digits)}${unit}`
        return (
          <label key={key}>
            <span>{label}</span>
            <input
              type="range"
              aria-label={`${title} ${label}`}
              min={min}
              max={max}
              step={step}
              value={value}
              onChange={(event) => adjust(ids, { [key]: Number(event.target.value) })}
              onPointerUp={commitDraft}
              onKeyUp={commitDraft}
              onBlur={commitDraft}
            />
            <output>{text}</output>
          </label>
        )
      })}
      <button onClick={reset}>Reset {title.toLowerCase()}</button>
    </fieldset>
  )
}

function TitleGroup({ clip }: { clip: Clip }) {
  const { retitle, commitDraft } = useTimeline.getState()
  const title = clip.title!
  return (
    <fieldset>
      <legend>Title</legend>
      <textarea
        aria-label="Title text"
        rows={3}
        value={title.text}
        onChange={(event) => retitle(clip.id, { text: event.target.value })}
        onBlur={commitDraft}
      />
      <label>
        <span>Size</span>
        <input
          type="range"
          aria-label="Title size"
          min={0.02}
          max={0.4}
          step={0.005}
          value={title.size}
          onChange={(event) => retitle(clip.id, { size: Number(event.target.value) })}
          onPointerUp={commitDraft}
          onKeyUp={commitDraft}
          onBlur={commitDraft}
        />
        <output>{+(title.size * 100).toFixed(1)}%</output>
      </label>
      <label>
        <span>Color</span>
        <input
          type="color"
          aria-label="Title color"
          value={title.color}
          onChange={(event) => retitle(clip.id, { color: event.target.value })}
          onBlur={commitDraft}
        />
      </label>
    </fieldset>
  )
}

function LutGroup({ sequence, clips }: { sequence: Sequence; clips: Clip[] }) {
  const { adjust, apply, commitDraft } = useTimeline.getState()
  const ids = clips.map((c) => c.id)
  const first = clips[0]
  /** The sequence as it is now, including anything still being dragged. */
  const latest = () => {
    commitDraft()
    return useTimeline.getState().history.present
  }
  const load = async (file: File) => {
    try {
      const lut = parseCube(await file.text(), file.name.replace(/\.cube$/i, ''))
      apply(addLut(latest(), lut, ids))
    } catch (error) {
      useEditor.setState({ status: `Couldn't import ${file.name}: ${(error as Error).message}` })
    }
  }
  return (
    <fieldset>
      <legend>Lookup table</legend>
      <label>
        <span>LUT</span>
        <select aria-label="Lookup table" value={first.lutId ?? ''} onChange={(event) => apply(setLut(latest(), ids, event.target.value || undefined))}>
          <option value="">None</option>
          {sequence.luts?.map((lut) => (
            <option key={lut.id} value={lut.id}>
              {lut.name}
            </option>
          ))}
        </select>
      </label>
      {first.lutId && (
        <label>
          <span>Amount</span>
          <input
            type="range"
            aria-label="Lookup table amount"
            min={0}
            max={1}
            step={0.01}
            value={first.props.lutAmount}
            onChange={(event) => adjust(ids, { lutAmount: Number(event.target.value) })}
            onPointerUp={commitDraft}
            onKeyUp={commitDraft}
            onBlur={commitDraft}
          />
          <output>{Math.round(first.props.lutAmount * 100)}%</output>
        </label>
      )}
      <label>
        <span>Import</span>
        <input
          type="file"
          accept=".cube"
          aria-label="Import a .cube file"
          onChange={(event) => {
            const file = event.target.files?.[0]
            // Cleared so that the same file can be chosen again.
            event.target.value = ''
            if (file) void load(file)
          }}
        />
      </label>
    </fieldset>
  )
}

export function ClipControls({ sequence, selection }: { sequence: Sequence; selection: string[] }) {
  const chosen = (kind: 'video' | 'audio') =>
    sequence.tracks.filter((t) => t.kind === kind).flatMap((t) => t.clips.filter((c) => selection.includes(c.id)))
  const all = groups(sequence)
  const titles = chosen('video').filter((c) => c.title)
  return (
    <>
      {titles.length === 1 && <TitleGroup key={titles[0].id} clip={titles[0]} />}
      {(['video', 'audio'] as const).map((kind) => {
        const clips = chosen(kind)
        if (clips.length === 0) return null
        return all[kind].flatMap((group) => [
          <Group key={kind + group.title} {...group} clips={clips} />,
          ...(group.title === 'Color'
            ? [
                <ColorWheels key="wheels" clips={clips} />,
                <Curves key={`curves ${clips[0].id}`} clips={clips} />,
                <LutGroup key="lut" sequence={sequence} clips={clips} />,
                <Masks key="masks" clips={clips} />,
              ]
            : []),
        ])
      })}
    </>
  )
}
