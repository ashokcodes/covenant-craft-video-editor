/** Draws title text as a transparent picture the size of the output frame. */
import type { Title } from '../model/sequence'

const CACHE_SIZE = 8
const LINE_HEIGHT = 1.2

const cache = new Map<string, OffscreenCanvas>()

export function titlePicture({ text, size, color }: Title, width: number, height: number): OffscreenCanvas {
  const key = JSON.stringify([text, size, color, width, height])
  let canvas = cache.get(key)
  if (canvas) {
    cache.delete(key)
  } else {
    canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext('2d')!
    const letters = Math.max(1, size * height)
    context.font = `600 ${letters}px "Segoe UI", system-ui, sans-serif`
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillStyle = color
    // A soft shadow keeps text readable over bright pictures.
    context.shadowColor = 'rgba(0, 0, 0, 0.7)'
    context.shadowBlur = letters * 0.12
    context.shadowOffsetY = letters * 0.04
    const lines = text.split('\n')
    lines.forEach((line, i) => {
      context.fillText(line, width / 2, height / 2 + (i - (lines.length - 1) / 2) * letters * LINE_HEIGHT)
    })
  }
  cache.set(key, canvas)
  for (const oldest of cache.keys()) {
    if (cache.size <= CACHE_SIZE) break
    cache.delete(oldest)
  }
  return canvas
}
