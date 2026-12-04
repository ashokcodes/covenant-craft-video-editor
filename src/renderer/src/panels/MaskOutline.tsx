/** The chosen mask drawn over the timeline picture. Drag its centre to move it. */
import { type RefObject, useLayoutEffect, useState } from 'react'
import { makeMask } from '../../../model/grade'
import { clipEnd, placePicture, setMasks } from '../../../model/sequence'
import { useEditor } from '../editorStore'
import { useLibrary } from '../libraryStore'
import { useMaskChoice } from '../maskStore'
import { useTimeline } from '../timelineStore'

interface Box {
  left: number
  top: number
  width: number
  height: number
}

export function MaskOutline({ canvas }: { canvas: RefObject<HTMLCanvasElement | null> }) {
  const sequence = useTimeline((s) => s.draft ?? s.history.present)
  const selection = useTimeline((s) => s.selection)
  const playhead = useTimeline((s) => s.playheadUs)
  const mode = useEditor((s) => s.mode)
  const playing = useEditor((s) => s.speed !== 0)
  const shown = useEditor((s) => s.shown)
  const items = useLibrary((s) => s.items)
  const index = useMaskChoice((s) => s.index)
  const outline = useMaskChoice((s) => s.outline)
  const [box, setBox] = useState<Box | null>(null)

  // Follows the canvas as the panel is resized.
  useLayoutEffect(() => {
    const element = canvas.current
    if (!element) return setBox(null)
    const read = () => setBox({ left: element.offsetLeft, top: element.offsetTop, width: element.offsetWidth, height: element.offsetHeight })
    read()
    const observer = new ResizeObserver(read)
    observer.observe(element)
    observer.observe(element.parentElement!)
    return () => observer.disconnect()
  }, [canvas, shown, mode])

  const clips = sequence.tracks
    .filter((t) => t.kind === 'video')
    .flatMap((t) => t.clips.filter((c) => selection.includes(c.id) && c.start <= playhead + 500 && playhead + 500 < clipEnd(c)))
  const clip = clips[0]
  const mask = clip?.masks?.[Math.min(index, clip.masks.length - 1)]
  if (!outline || playing || mode !== 'sequence' || !box || !mask) return null

  const details = items.find((i) => i.id === clip.mediaId)?.details
  const size = { width: details?.width ?? sequence.width, height: details?.height ?? sequence.height }
  const picture = placePicture({ width: sequence.width, height: sequence.height, scale: 1 }, size, clip.props)
  const cx = picture.x + mask.x * picture.w
  const cy = picture.y + mask.y * picture.h
  const w = mask.width * picture.w
  const h = mask.height * picture.h

  const move = (event: React.PointerEvent<SVGCircleElement>) => {
    if (event.buttons !== 1) return
    const area = event.currentTarget.ownerSVGElement!.getBoundingClientRect()
    const x = (((event.clientX - area.left) / area.width) * sequence.width - picture.x) / picture.w
    const y = (((event.clientY - area.top) / area.height) * sequence.height - picture.y) / picture.h
    const target = clip.masks!.indexOf(mask)
    useTimeline.getState().rework((s) =>
      setMasks(s, [clip.id], clip.masks!.map((m, i) => (i === target ? makeMask({ x, y }, m) : m))),
    )
  }

  return (
    <svg className="mask-outline" style={box} viewBox={`0 0 ${sequence.width} ${sequence.height}`} preserveAspectRatio="none">
      <g transform={`rotate(${mask.rotation} ${cx} ${cy})`}>
        {mask.shape === 'ellipse' ? <ellipse cx={cx} cy={cy} rx={w / 2} ry={h / 2} /> : <rect x={cx - w / 2} y={cy - h / 2} width={w} height={h} />}
      </g>
      <circle
        cx={cx}
        cy={cy}
        r={sequence.height / 60}
        onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
        onPointerMove={move}
        onPointerUp={() => useTimeline.getState().commitDraft()}
      />
    </svg>
  )
}
