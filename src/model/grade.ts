/** Colour wheels, curves and masks: their data, limits and the maths shared outside the GPU. */

export type Point = [number, number]

/** Tone curves map 0 to 1 onto 0 to 1. In hueSat, x is the hue as a turn and y of 0.5 leaves saturation alone. */
export type CurveChannel = 'master' | 'red' | 'green' | 'blue' | 'hueSat'
export const CURVE_CHANNELS: readonly CurveChannel[] = ['master', 'red', 'green', 'blue', 'hueSat']
export type Curves = Partial<Record<CurveChannel, Point[]>>

export const MAX_POINTS = 16
export const MAX_MASKS = 4
/** Entries in the table the GPU reads. */
export const CURVE_STEPS = 256

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

/** Sorted, within range and one point per position. Undefined if the curve would change nothing. */
export function cleanCurve(channel: CurveChannel, points: readonly Point[]): Point[] | undefined {
  if (!points.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))) {
    throw new Error('Curve points must be pairs of numbers')
  }
  const byX = new Map(points.map(([x, y]) => [clamp(x, 0, 1), clamp(y, 0, 1)]))
  // Hue goes round in a circle, so its two ends are one place.
  if (channel === 'hueSat' && byX.has(1)) {
    if (!byX.has(0)) byX.set(0, byX.get(1)!)
    byX.delete(1)
  }
  const clean = [...byX].sort((a, b) => a[0] - b[0])
  if (clean.length > MAX_POINTS) throw new Error(`A curve can have at most ${MAX_POINTS} points`)
  const neutral = channel === 'hueSat' ? clean.every(([, y]) => y === 0.5) : clean.every(([x, y]) => x === y)
  return neutral ? undefined : clean
}

/** A smooth curve through the points that never overshoots them, flat beyond the first and last. */
export function curveValue(points: readonly Point[], x: number): number {
  const n = points.length
  if (n === 0) return x
  if (x <= points[0][0]) return points[0][1]
  if (x >= points[n - 1][0]) return points[n - 1][1]
  let i = 0
  while (x > points[i + 1][0]) i++
  const slope = (a: number) => (points[a + 1][1] - points[a][1]) / (points[a + 1][0] - points[a][0])
  const tangent = (a: number) => {
    if (a === 0) return slope(0)
    if (a === n - 1) return slope(n - 2)
    const before = slope(a - 1)
    const after = slope(a)
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after)
  }
  const [x0, y0] = points[i]
  const [x1, y1] = points[i + 1]
  const w = x1 - x0
  const t = (x - x0) / w
  const t2 = t * t
  const t3 = t2 * t
  const y = (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * w * tangent(i) + (3 * t2 - 2 * t3) * y1 + (t3 - t2) * w * tangent(i + 1)
  return clamp(y, 0, 1)
}

/** The hue curve, which wraps around from the last point to the first. */
export function hueValue(points: readonly Point[], hue: number): number {
  const n = points.length
  if (n === 0) return 0.5
  const after = points.findIndex(([x]) => x > hue)
  const next = after < 0 ? 0 : after
  const previous = (next + n - 1) % n
  const [x0, y0] = points[previous]
  const [x1, y1] = points[next]
  const span = (x1 - x0 + 1) % 1 || 1
  const t = ((hue - x0 + 1) % 1) / span
  return y0 + (y1 - y0) * t * t * (3 - 2 * t)
}

/** Four numbers per step: red, green and blue out, then the saturation multiplier for a hue. */
export function bakeCurves(curves: Curves): Float32Array<ArrayBuffer> {
  const table = new Float32Array(CURVE_STEPS * 4)
  const channels = [curves.red, curves.green, curves.blue]
  for (let i = 0; i < CURVE_STEPS; i++) {
    const x = i / (CURVE_STEPS - 1)
    const master = curveValue(curves.master ?? [], x)
    channels.forEach((points, c) => (table[i * 4 + c] = curveValue(points ?? [], master)))
    table[i * 4 + 3] = hueValue(curves.hueSat ?? [], x % 1) * 2
  }
  return table
}

/** The direction a colour wheel pushes: the hue's colour with its brightness taken out. */
export function wheelColor(hueDegrees: number, amount: number): [number, number, number] {
  const channel = (offset: number) => {
    const k = (offset + hueDegrees / 60) % 6
    return 1 - clamp(Math.min(k, 4 - k), 0, 1)
  }
  const rgb = [channel(5), channel(3), channel(1)]
  const luma = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]
  return rgb.map((v) => (v - luma) * amount) as [number, number, number]
}

/** An area of the picture with its own adjustments. */
export interface Mask {
  shape: 'ellipse' | 'rectangle'
  /** Centre and size as fractions of the picture, so 0.5, 0.5 is the middle. */
  x: number
  y: number
  width: number
  height: number
  /** Degrees clockwise. */
  rotation: number
  /** 0 is a hard edge, 1 the softest. */
  feather: number
  /** Adjusts everything outside the shape instead. */
  invert: boolean
  /** Keeps the area sharp when the background is blurred, for things that aren't people. */
  sharp: boolean
  exposure: number
  temperature: number
  tint: number
  contrast: number
  saturation: number
}

export const DEFAULT_MASK: Readonly<Mask> = {
  shape: 'ellipse',
  x: 0.5,
  y: 0.5,
  width: 0.4,
  height: 0.5,
  rotation: 0,
  feather: 0.4,
  invert: false,
  sharp: false,
  exposure: 0,
  temperature: 0,
  tint: 0,
  contrast: 1,
  saturation: 1,
}

export const MASK_LIMITS = {
  x: [-0.5, 1.5],
  y: [-0.5, 1.5],
  width: [0.01, 3],
  height: [0.01, 3],
  rotation: [-180, 180],
  feather: [0, 1],
  exposure: [-4, 4],
  temperature: [-1, 1],
  tint: [-1, 1],
  contrast: [0, 2],
  saturation: [0, 2],
} as const

/** A complete mask within limits, taking anything not given from the base. */
export function makeMask(change: Partial<Mask>, base: Readonly<Mask> = DEFAULT_MASK): Mask {
  const mask: Mask = { ...base }
  for (const key of Object.keys(MASK_LIMITS) as (keyof typeof MASK_LIMITS)[]) {
    const value = change[key]
    if (Number.isFinite(value)) mask[key] = clamp(value!, ...(MASK_LIMITS[key] as readonly [number, number]))
  }
  if (change.shape === 'ellipse' || change.shape === 'rectangle') mask.shape = change.shape
  if (typeof change.invert === 'boolean') mask.invert = change.invert
  if (typeof change.sharp === 'boolean') mask.sharp = change.sharp
  return mask
}
