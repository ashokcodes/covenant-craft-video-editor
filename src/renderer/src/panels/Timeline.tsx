import { type PointerEvent as ReactPointerEvent, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  type Clip,
  type Edge,
  type Sequence,
  type Track,
  clipEnd,
  moveClips,
  sequenceEnd,
  snapDelta,
  snapPoints,
  snapToFrame,
  trimClip,
  withLinked,
} from '../../../model/sequence'
import { formatTime } from '../../../model/time'
import { useEditor } from '../editorStore'
import { useLibrary } from '../libraryStore'
import { seekTimeline } from '../seek'
import { Waveform } from '../Waveform'
import { useTimeline } from '../timelineStore'

export const MEDIA_DRAG_TYPE = 'application/x-media-id'

const NAME_WIDTH = 44
const SNAP_PIXELS = 8
/** How close to a clip's edge a press must be to trim rather than move. */
const EDGE_PIXELS = 7
/** Pointer movement before a press becomes a drag. */
const DRAG_PIXELS = 3
const TICK_SECONDS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800]

const toPixels = (micros: number) => (micros / 1e6) * useTimeline.getState().pixelsPerSecond
const toMicros = (pixels: number) => Math.round((pixels / useTimeline.getState().pixelsPerSecond) * 1e6)

/** Timeline time under a pointer, given any element that spans a lane. */
const timeAt = (lane: Element, clientX: number) => Math.max(0, toMicros(clientX - lane.getBoundingClientRect().left))

/** Follows the pointer until it's released. Escape cancels. */
function track(move: (event: PointerEvent) => void, finish: (cancelled: boolean) => void): void {
  const stop = (cancelled: boolean) => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', cancel)
    window.removeEventListener('keydown', key, true)
    finish(cancelled)
  }
  const up = () => stop(false)
  const cancel = () => stop(true)
  const key = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    stop(true)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', cancel)
  window.addEventListener('keydown', key, true)
}

/** The nearest snap point to a time, or the time itself. */
function snapTime(sequence: Sequence, time: number, ignore = new Set<string>()): number {
  const { snapping, playheadUs } = useTimeline.getState()
  if (!snapping) return time
  return time + snapDelta([time], 0, snapPoints(sequence, playheadUs, ignore), toMicros(SNAP_PIXELS)).delta
}

function startDrag(event: ReactPointerEvent, clip: Clip, owner: Track, edge: Edge | null, setSnapLine: (at: number | null) => void) {
  const base = useTimeline.getState().history.present
  const moving = withLinked(base, useTimeline.getState().selection)
  const origin = { x: event.clientX, y: event.clientY }
  let dragging = false

  track(
    (pointer) => {
      if (!dragging && Math.hypot(pointer.clientX - origin.x, pointer.clientY - origin.y) < DRAG_PIXELS) return
      dragging = true
      const { snapping, playheadUs } = useTimeline.getState()
      const points = snapPoints(base, playheadUs, edge ? withLinked(base, [clip.id]) : moving)
      const reach = snapping ? toMicros(SNAP_PIXELS) : -1
      let delta = toMicros(pointer.clientX - origin.x)

      if (edge) {
        const from = edge === 'start' ? clip.start : clipEnd(clip)
        const snapped = snapDelta([from], delta, points, reach)
        const time = snapped.at ?? snapToFrame(base, from + snapped.delta)
        setSnapLine(snapped.at)
        useTimeline.setState({ draft: trimClip(base, clip.id, edge, time) })
        return
      }

      const edges = base.tracks.flatMap((t) => t.clips.filter((c) => moving.has(c.id)).flatMap((c) => [c.start, clipEnd(c)]))
      const snapped = snapDelta(edges, delta, points, reach)
      delta = snapped.at !== null ? snapped.delta : snapToFrame(base, clip.start + delta) - clip.start
      setSnapLine(snapped.at)
      // Which track of the same kind is the pointer over?
      const sameKind = base.tracks.filter((t) => t.kind === owner.kind)
      const over = document.elementsFromPoint(pointer.clientX, pointer.clientY).find((e) => e.hasAttribute('data-track'))
      const target = sameKind.findIndex((t) => t.id === over?.getAttribute('data-track'))
      const shift = target < 0 ? 0 : target - sameKind.findIndex((t) => t.id === owner.id)
      useTimeline.setState({ draft: moveClips(base, moving, delta, owner.kind, shift) })
    },
    (cancelled) => {
      setSnapLine(null)
      const { draft } = useTimeline.getState()
      if (cancelled || !draft) useTimeline.setState({ draft: null })
      else useTimeline.getState().apply(draft)
    },
  )
}

/** Which edge is under the pointer. Narrow clips keep a middle third for moving. */
function edgeAt({ left, right, width }: DOMRect, x: number): Edge | null {
  const reach = Math.min(EDGE_PIXELS, width / 3)
  if (x - left <= reach) return 'start'
  if (right - x <= reach) return 'end'
  return null
}

interface ClipViewProps {
  clip: Clip
  owner: Track
  setSnapLine: (at: number | null) => void
  /** The part of the lanes in view, in pixels. */
  scroll: number
  view: number
}

function ClipView({ clip, owner, setSnapLine, scroll, view }: ClipViewProps) {
  const pixelsPerSecond = useTimeline((s) => s.pixelsPerSecond)
  const selected = useTimeline((s) => s.selection.includes(clip.id))
  const tool = useTimeline((s) => s.tool)
  const file = useLibrary((s) => s.items.find((i) => i.id === clip.mediaId)?.name ?? 'Missing file')
  const name = clip.title ? clip.title.text.split('\n')[0] || 'Empty title' : file

  const press = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.stopPropagation()
    // Keeps the browser from starting a text selection while dragging.
    event.preventDefault()
    event.currentTarget.focus()
    useEditor.getState().pause()
    const timeline = useTimeline.getState()
    if (tool === 'cut') {
      const time = snapTime(timeline.history.present, timeAt(event.currentTarget.parentElement!, event.clientX))
      timeline.split(time, [clip.id])
      return
    }
    const extend = event.ctrlKey || event.shiftKey
    if (extend || !selected) timeline.select(clip.id, extend)
    const edge = edgeAt(event.currentTarget.getBoundingClientRect(), event.clientX)
    if (edge) timeline.select(clip.id)
    if (useTimeline.getState().selection.includes(clip.id)) startDrag(event, clip, owner, edge, setSnapLine)
  }

  const left = (clip.start / 1e6) * pixelsPerSecond
  const width = Math.max(2, (clip.duration / 1e6) * pixelsPerSecond)
  const visibleFrom = Math.max(0, Math.floor(scroll - left))
  const visible = Math.ceil(Math.min(width, scroll + view - left)) - visibleFrom

  return (
    <div
      className={`clip ${selected ? 'selected' : ''} ${clip.title ? 'titled' : ''}`}
      style={{ left, width }}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={`${name} on ${owner.name} at ${formatTime(clip.start)}`}
      title={name}
      data-clip={clip.id}
      data-start={clip.start}
      data-duration={clip.duration}
      onPointerDown={press}
      onFocus={() => !selected && useTimeline.getState().select(clip.id)}
    >
      {owner.kind === 'audio' && visible > 0 && (
        <Waveform clip={clip} from={visibleFrom} width={visible} pixelsPerSecond={pixelsPerSecond} />
      )}
      {clip.props.dissolve > 0 && <span className="dissolve" style={{ width: (clip.props.dissolve / 1e6) * pixelsPerSecond }} />}
      {tool === 'select' && <span className="handle start" />}
      <span className="label">{name}</span>
      {tool === 'select' && <span className="handle end" />}
    </div>
  )
}

function RulerMarker() {
  const playhead = useTimeline((s) => s.playheadUs)
  const pixelsPerSecond = useTimeline((s) => s.pixelsPerSecond)
  return <i className="marker" style={{ left: (playhead / 1e6) * pixelsPerSecond }} />
}

function Ruler({ width, scroll, view }: { width: number; scroll: number; view: number }) {
  const pixelsPerSecond = useTimeline((s) => s.pixelsPerSecond)
  const step = TICK_SECONDS.find((s) => s * pixelsPerSecond >= 80) ?? 3600
  const first = Math.floor(scroll / pixelsPerSecond / step)
  const count = Math.ceil(view / pixelsPerSecond / step) + 2

  const scrub = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    const lane = event.currentTarget
    const go = (x: number) => seekTimeline(snapTime(useTimeline.getState().history.present, timeAt(lane, x)))
    go(event.clientX)
    track(
      (pointer) => go(pointer.clientX),
      () => {},
    )
  }

  return (
    <div className="ruler" style={{ width }} onPointerDown={scrub}>
      <RulerMarker />
      {Array.from({ length: count }, (_, i) => (first + i) * step)
        .filter((s) => s * pixelsPerSecond <= width)
        .map((seconds) => (
          <span key={seconds} style={{ left: seconds * pixelsPerSecond }}>
            {formatTime(Math.round(seconds * 1e6)).slice(3, step < 1 ? 10 : 8)}
          </span>
        ))}
    </div>
  )
}

/** Drawn separately so that playback doesn't re-render the clips. */
function Playhead({ scroller }: { scroller: React.RefObject<HTMLDivElement | null> }) {
  const playhead = useTimeline((s) => s.playheadUs)
  const pixelsPerSecond = useTimeline((s) => s.pixelsPerSecond)
  const playing = useEditor((s) => s.mode === 'sequence' && s.speed !== 0)
  const x = (playhead / 1e6) * pixelsPerSecond

  useEffect(() => {
    const element = scroller.current
    if (!playing || !element) return
    const view = element.clientWidth - NAME_WIDTH
    if (x < element.scrollLeft || x > element.scrollLeft + view - 20) element.scrollLeft = Math.max(0, x - 40)
  }, [x, playing, scroller])

  return <div className="playhead" style={{ left: NAME_WIDTH + x }} data-time={playhead} />
}

export function Timeline() {
  const sequence = useTimeline((s) => s.draft ?? s.history.present)
  const pixelsPerSecond = useTimeline((s) => s.pixelsPerSecond)
  const tool = useTimeline((s) => s.tool)
  const snapping = useTimeline((s) => s.snapping)
  const { zoom, fit, addTrack } = useTimeline.getState()
  const scroller = useRef<HTMLDivElement>(null)
  const [snapLine, setSnapLine] = useState<number | null>(null)
  const [scroll, setScroll] = useState(0)
  const [view, setView] = useState(800)
  // Room to drag clips past the current end.
  const width = Math.max(view, toPixels(sequenceEnd(sequence)) + view / 2)

  useLayoutEffect(() => {
    const element = scroller.current!
    const observer = new ResizeObserver(() => {
      const next = Math.max(100, element.clientWidth - NAME_WIDTH)
      setView(next)
      useTimeline.setState({ viewWidth: next })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // Ctrl + wheel zooms around the pointer. React's wheel events can't cancel the browser's own zoom.
  useEffect(() => {
    const element = scroller.current!
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return
      event.preventDefault()
      const x = event.clientX - element.getBoundingClientRect().left - NAME_WIDTH
      const seconds = (element.scrollLeft + x) / useTimeline.getState().pixelsPerSecond
      useTimeline.getState().zoom(event.deltaY < 0 ? 1.25 : 0.8)
      requestAnimationFrame(() => (element.scrollLeft = seconds * useTimeline.getState().pixelsPerSecond - x))
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [])

  const drop = (event: React.DragEvent<HTMLDivElement>, trackId: string) => {
    const id = event.dataTransfer.getData(MEDIA_DRAG_TYPE)
    const item = useLibrary.getState().items.find((i) => i.id === id)
    if (!item) return
    event.preventDefault()
    const timeline = useTimeline.getState()
    timeline.insert(item, snapTime(timeline.history.present, timeAt(event.currentTarget, event.clientX)), trackId)
  }

  const toggle = (label: string, title: string, active: boolean, onClick: () => void) => (
    <button title={title} aria-label={title} aria-pressed={active} className={active ? 'active' : ''} onClick={onClick}>
      {label}
    </button>
  )

  return (
    <div className={`timeline ${tool}`}>
      <div className="tools" role="toolbar" aria-label="Timeline tools" aria-orientation="vertical">
        {toggle('V', 'Select (V)', tool === 'select', () => useTimeline.setState({ tool: 'select' }))}
        {toggle('C', 'Cut (C)', tool === 'cut', () => useTimeline.setState({ tool: 'cut' }))}
        {toggle('⊓', 'Snapping (S)', snapping, () => useTimeline.setState({ snapping: !snapping }))}
        <button title="Zoom in (+)" aria-label="Zoom in" onClick={() => zoom(1.5)}>
          ＋
        </button>
        <button title="Zoom out (−)" aria-label="Zoom out" onClick={() => zoom(1 / 1.5)}>
          −
        </button>
        <button title="Fit the whole timeline (\)" aria-label="Fit" onClick={fit}>
          ↔
        </button>
        <button title="Add a video track" aria-label="Add a video track" onClick={() => addTrack('video')}>
          +V
        </button>
        <button title="Add an audio track" aria-label="Add an audio track" onClick={() => addTrack('audio')}>
          +A
        </button>
      </div>
      <div className="tracks" ref={scroller} onScroll={(event) => setScroll(event.currentTarget.scrollLeft)}>
        <div className="content" style={{ width: NAME_WIDTH + width }}>
          <div className="ruler-row">
            <span className="track-name" />
            <Ruler width={width} scroll={scroll} view={view} />
          </div>
          {sequence.tracks.map((owner) => (
            <div className={`track ${owner.kind}`} key={owner.id}>
              <span className="track-name">{owner.name}</span>
              <div
                className="lane"
                style={{ width, backgroundSize: `${Math.max(8, pixelsPerSecond)}px 100%` }}
                data-track={owner.id}
                onPointerDown={() => useTimeline.getState().select(null)}
                onDragOver={(event) => {
                  if (!event.dataTransfer.types.includes(MEDIA_DRAG_TYPE)) return
                  event.preventDefault()
                  event.dataTransfer.dropEffect = 'copy'
                }}
                onDrop={(event) => drop(event, owner.id)}
              >
                {owner.clips.map((clip) => (
                  <ClipView key={clip.id} clip={clip} owner={owner} setSnapLine={setSnapLine} scroll={scroll} view={view} />
                ))}
              </div>
            </div>
          ))}
          <Playhead scroller={scroller} />
          {snapLine !== null && <div className="snap-line" style={{ left: NAME_WIDTH + toPixels(snapLine) }} />}
        </div>
      </div>
    </div>
  )
}
