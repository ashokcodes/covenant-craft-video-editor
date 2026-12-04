/** Histogram, waveform, parade and vectorscope of the frame in the preview. */
import type { IDockviewPanelProps } from 'dockview-react'
import { useEffect, useRef, useState } from 'react'
import { LEVELS, SKIN_ANGLE, VECTOR_SIZE, chroma, measure, scopes } from '../../../model/scopes'
import { useEditor } from '../editorStore'

const VIEWS = { waveform: 'Waveform', parade: 'RGB parade', vectorscope: 'Vectorscope', histogram: 'Histogram' } as const
type View = keyof typeof VIEWS

/** Width the frame is shrunk to before measuring, which keeps up with playback. */
const SAMPLE_WIDTH = 384
const INTERVAL_MS = 100
const COLORS = [
  [255, 80, 80],
  [80, 230, 80],
  [90, 140, 255],
  [215, 215, 215],
]

/** Brighter where more pixels land. */
const glow = (count: number, typical: number) => Math.min(1, Math.sqrt(count / typical))

function drawWaveform(context: CanvasRenderingContext2D, data: ReturnType<typeof scopes>, channels: number[], rows: number) {
  const { columns, waveform } = data
  const image = context.createImageData(columns * channels.length, LEVELS)
  channels.forEach((c, part) => {
    for (let level = 0; level < LEVELS; level++) {
      for (let x = 0; x < columns; x++) {
        const count = waveform[c][level * columns + x]
        if (!count) continue
        const i = ((LEVELS - 1 - level) * image.width + part * columns + x) * 4
        image.data.set([...COLORS[c], 255 * glow(count, rows / 12)], i)
      }
    }
  })
  context.canvas.width = image.width
  context.canvas.height = LEVELS
  context.putImageData(image, 0, 0)
  context.strokeStyle = '#ffffff30'
  for (const level of [0, 0.25, 0.5, 0.75, 1]) {
    const y = Math.round((1 - level) * (LEVELS - 1)) + 0.5
    context.beginPath()
    context.moveTo(0, y)
    context.lineTo(image.width, y)
    context.stroke()
  }
}

function drawVectors(context: CanvasRenderingContext2D, data: ReturnType<typeof scopes>) {
  const image = context.createImageData(VECTOR_SIZE, VECTOR_SIZE)
  data.vectors.forEach((count, i) => {
    if (count) image.data.set([140, 240, 170, 255 * Math.max(0.15, glow(count, 40))], i * 4)
  })
  context.canvas.width = context.canvas.height = VECTOR_SIZE
  context.putImageData(image, 0, 0)
  const centre = (VECTOR_SIZE - 1) / 2
  const place = (cb: number, cr: number): [number, number] => [(cb + 0.5) * (VECTOR_SIZE - 1), (0.5 - cr) * (VECTOR_SIZE - 1)]
  context.strokeStyle = '#ffffff40'
  context.beginPath()
  context.arc(centre, centre, centre - 1, 0, Math.PI * 2)
  context.moveTo(centre, 0)
  context.lineTo(centre, VECTOR_SIZE)
  context.moveTo(0, centre)
  context.lineTo(VECTOR_SIZE, centre)
  context.stroke()
  // Where fully saturated colours at 75% fall.
  context.fillStyle = '#ccc'
  context.font = '10px sans-serif'
  for (const [name, r, g, b] of [['R', 1, 0, 0], ['Yl', 1, 1, 0], ['G', 0, 1, 0], ['Cy', 0, 1, 1], ['B', 0, 0, 1], ['Mg', 1, 0, 1]] as const) {
    const [x, y] = place(...chroma(r * 0.75, g * 0.75, b * 0.75))
    context.strokeRect(x - 3, y - 3, 6, 6)
    context.fillText(name, x + 5, y - 3)
  }
  const angle = (SKIN_ANGLE * Math.PI) / 180
  context.strokeStyle = '#e0a070'
  context.beginPath()
  context.moveTo(centre, centre)
  context.lineTo(centre + Math.cos(angle) * centre, centre - Math.sin(angle) * centre)
  context.stroke()
}

function drawHistogram(context: CanvasRenderingContext2D, data: ReturnType<typeof scopes>) {
  const height = 160
  context.canvas.width = LEVELS
  context.canvas.height = height
  // The ends can hold huge spikes, which would flatten everything else.
  const peak = Math.max(1, ...data.histogram.map((h) => Math.max(...h.subarray(1, LEVELS - 1))))
  context.globalCompositeOperation = 'lighter'
  for (const [c, counts] of data.histogram.entries()) {
    context.fillStyle = `rgb(${COLORS[c]} / ${c === 3 ? 0.3 : 0.6})`
    counts.forEach((count, x) => {
      const h = Math.min(1, count / peak) * height
      context.fillRect(x, height - h, 1, h)
    })
  }
  context.globalCompositeOperation = 'source-over'
}

export function Scopes({ api }: IDockviewPanelProps) {
  // Nothing is measured while the panel is behind another tab.
  const [visible, setVisible] = useState(api.isVisible)
  useEffect(() => {
    setVisible(api.isVisible)
    const watching = api.onDidVisibilityChange((event) => setVisible(event.isVisible))
    return () => watching.dispose()
  }, [api])
  const [view, setView] = useState<View>('waveform')
  const canvas = useRef<HTMLCanvasElement>(null)
  const [summary, setSummary] = useState('')
  const shown = useEditor((s) => s.shown)
  const sample = useRef<OffscreenCanvasRenderingContext2D | null>(null)
  const last = useRef(0)

  useEffect(() => {
    const update = () => {
      const bitmap = useEditor.getState().shown?.bitmap
      const target = canvas.current?.getContext('2d')
      // A closed bitmap reports zero size and can't be drawn.
      if (!visible || !target || !bitmap || bitmap.width === 0) return
      last.current = performance.now()
      const width = Math.min(SAMPLE_WIDTH, bitmap.width)
      const height = Math.max(1, Math.round((bitmap.height * width) / bitmap.width))
      const context = (sample.current ??= new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!)
      context.canvas.width = width
      context.canvas.height = height
      context.drawImage(bitmap, 0, 0, width, height)
      const { data } = context.getImageData(0, 0, width, height)
      const result = scopes(data, width, height)
      if (view === 'histogram') drawHistogram(target, result)
      else if (view === 'vectorscope') drawVectors(target, result)
      else drawWaveform(target, result, view === 'parade' ? [0, 1, 2] : [3], height)
      const { brightness, clipped_percent, skin } = measure(data, width, height)
      setSummary(
        `Black ${brightness.black_point} · median ${brightness.median} · white ${brightness.white_point} · ` +
          `clipped ${clipped_percent.black}% / ${clipped_percent.white}%${skin ? ` · skin ${skin.vectorscope_angle}°` : ''}`,
      )
    }
    // At once if it has been a while, otherwise shortly, so playback isn't slowed and the last frame is never missed.
    const wait = Math.max(0, INTERVAL_MS - (performance.now() - last.current))
    if (wait === 0) return update()
    const timer = setTimeout(update, wait)
    return () => clearTimeout(timer)
  }, [shown, view, visible])

  return (
    <div className="panel scopes">
      <select aria-label="Scope" value={view} onChange={(event) => setView(event.target.value as View)}>
        {Object.entries(VIEWS).map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
      <div className="scope">
        <canvas ref={canvas} className={`view-${view}`} hidden={!shown} />
        {!shown && <p className="hint">Show a frame in the preview to measure it.</p>}
      </div>
      {shown && <output>{summary}</output>}
    </div>
  )
}
