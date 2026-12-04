/** Controls for how the selected clips look and sound. */
import { type Clip, type ClipProps, DEFAULT_PROPS, type Sequence } from '../../../model/sequence'
import { useTimeline } from '../timelineStore'

interface Control {
  key: keyof ClipProps
  label: string
  min: number
  max: number
  step: number
  /** Multiplies the stored value for display. */
  factor?: number
  unit?: string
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
          { key: 'brightness', label: 'Brightness', min: -1, max: 1, step: 0.01, ...PERCENT },
          { key: 'contrast', label: 'Contrast', min: 0, max: 2, step: 0.01, ...PERCENT },
          { key: 'saturation', label: 'Saturation', min: 0, max: 2, step: 0.01, ...PERCENT },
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
      {controls.map(({ key, label, min, max, step, factor = 1, unit = '' }) => {
        const value = clips[0].props[key]
        const text = `${+(value * factor).toFixed(factor === 1 ? 0 : 1)}${unit}`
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
        return clips.length > 0 && all[kind].map((group) => <Group key={kind + group.title} {...group} clips={clips} />)
      })}
    </>
  )
}
