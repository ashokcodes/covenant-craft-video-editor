/** Measurements of a picture, for the scopes and for the assistant. Pixels are RGBA bytes. */

/** Part of a picture as fractions: left, top, width and height. */
export type Region = [number, number, number, number]

export const LEVELS = 256
export const VECTOR_SIZE = 256
/** Where skin of every complexion tends to fall on a vectorscope, in degrees. */
export const SKIN_ANGLE = 123

export const luma = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b
/** Blue and red colour difference (BT.709), each from -0.5 to 0.5 for inputs of 0 to 1. */
export const chroma = (r: number, g: number, b: number): [number, number] => {
  const y = luma(r, g, b)
  return [(b - y) / 1.8556, (r - y) / 1.5748]
}

export interface Scopes {
  /** Pixels at each level of red, green, blue and brightness. */
  histogram: [Uint32Array, Uint32Array, Uint32Array, Uint32Array]
  /** For each of red, green, blue and brightness: columns × levels. */
  waveform: [Uint32Array, Uint32Array, Uint32Array, Uint32Array]
  columns: number
  /** Colour difference, VECTOR_SIZE square, with red up. */
  vectors: Uint32Array
}

export function scopes(pixels: Uint8ClampedArray, width: number, height: number, columns = 256): Scopes {
  const four = (size: number) => [0, 1, 2, 3].map(() => new Uint32Array(size)) as Scopes['histogram']
  const result: Scopes = { histogram: four(LEVELS), waveform: four(columns * LEVELS), columns, vectors: new Uint32Array(VECTOR_SIZE ** 2) }
  const values = [0, 0, 0, 0]
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]]
      values[0] = r
      values[1] = g
      values[2] = b
      values[3] = Math.round(luma(r, g, b))
      const column = Math.floor((x * columns) / width)
      for (let c = 0; c < 4; c++) {
        result.histogram[c][values[c]]++
        result.waveform[c][values[c] * columns + column]++
      }
      const [cb, cr] = chroma(r / 255, g / 255, b / 255)
      const vx = Math.min(VECTOR_SIZE - 1, Math.max(0, Math.round((cb + 0.5) * (VECTOR_SIZE - 1))))
      const vy = Math.min(VECTOR_SIZE - 1, Math.max(0, Math.round((0.5 - cr) * (VECTOR_SIZE - 1))))
      result.vectors[vy * VECTOR_SIZE + vx]++
    }
  }
  return result
}

const round = (value: number, places = 1) => +value.toFixed(places)

/**
 * Numbers describing exposure and colour. Brightness and colours are percentages of full
 * scale; casts are how far each channel sits above or below the brightness.
 */
export function measure(pixels: Uint8ClampedArray, width: number, height: number, region: Region = [0, 0, 1, 1]) {
  const left = Math.min(width - 1, Math.max(0, Math.floor(region[0] * width)))
  const top = Math.min(height - 1, Math.max(0, Math.floor(region[1] * height)))
  const right = Math.min(width, Math.max(left + 1, Math.ceil((region[0] + region[2]) * width)))
  const bottom = Math.min(height, Math.max(top + 1, Math.ceil((region[1] + region[3]) * height)))
  const count = (right - left) * (bottom - top)
  const levels = new Uint32Array(LEVELS)
  const saturations = new Uint32Array(101)
  const sum = [0, 0, 0]
  // Shadows, midtones and highlights: red, green and blue offsets, then the number of pixels.
  const bands = [0, 1, 2].map(() => [0, 0, 0, 0])
  let black = 0
  let white = 0
  let skin = 0
  let skinBlue = 0
  let skinRed = 0
  let skinLuma = 0
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const i = (y * width + x) * 4
      const r = pixels[i] / 255
      const g = pixels[i + 1] / 255
      const b = pixels[i + 2] / 255
      const l = luma(r, g, b)
      levels[Math.round(l * 255)]++
      sum[0] += r
      sum[1] += g
      sum[2] += b
      if (l * 255 <= 2) black++
      if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) >= 253) white++
      const max = Math.max(r, g, b)
      const spread = max - Math.min(r, g, b)
      const saturation = max > 0 ? spread / max : 0
      saturations[Math.round(saturation * 100)]++
      const band = bands[l < 0.33 ? 0 : l < 0.67 ? 1 : 2]
      band[0] += r - l
      band[1] += g - l
      band[2] += b - l
      band[3]++
      const hue = max === r && spread > 0 ? ((g - b) / spread) * 60 : -1
      if (hue >= 5 && hue <= 50 && saturation >= 0.15 && saturation <= 0.75 && l >= 0.15 && l <= 0.9) {
        const [cb, cr] = chroma(r, g, b)
        skin++
        skinBlue += cb
        skinRed += cr
        skinLuma += l
      }
    }
  }
  const percentile = (histogram: Uint32Array, fraction: number, scale: number) => {
    let seen = 0
    for (let i = 0; i < histogram.length; i++) {
      seen += histogram[i]
      if (seen >= fraction * count) return round(i * scale)
    }
    return 100
  }
  const level = (fraction: number) => percentile(levels, fraction, 100 / 255)
  const rgb = (values: number[], divisor: number) => ({
    r: round((values[0] / divisor) * 100),
    g: round((values[1] / divisor) * 100),
    b: round((values[2] / divisor) * 100),
  })
  const [shadows, midtones, highlights] = bands.map((band) => (band[3] ? { ...rgb(band, band[3]), pixels_percent: round((band[3] / count) * 100) } : null))
  return {
    brightness: {
      black_point: level(0.005),
      low: level(0.05),
      median: level(0.5),
      high: level(0.95),
      white_point: level(0.995),
      mean: round(luma(sum[0], sum[1], sum[2]) / count * 100),
    },
    clipped_percent: { black: round((black / count) * 100, 2), white: round((white / count) * 100, 2) },
    mean_rgb: rgb(sum, count),
    cast: { shadows, midtones, highlights },
    saturation: { median: percentile(saturations, 0.5, 1), high: percentile(saturations, 0.95, 1) },
    // A colour-based guess: wood, sand and the like can count as skin too.
    skin:
      skin / count < 0.005
        ? null
        : {
            pixels_percent: round((skin / count) * 100),
            vectorscope_angle: round((Math.atan2(skinRed, skinBlue) * 180) / Math.PI),
            usual_angle: SKIN_ANGLE,
            brightness: round((skinLuma / skin) * 100),
          },
  }
}
