/**
 * Colour lookup tables from .cube files. They are kept inside the project, so it still opens
 * when the file they came from has gone.
 */

export interface Lut {
  id: string
  name: string
  /** Points along each side of the cube. */
  size: number
  /** Input values mapped to the first and last points. */
  domainMin: [number, number, number]
  domainMax: [number, number, number]
  /** Red, green and blue of every point, red changing fastest, as base64 of 16-bit values. */
  data: string
}

export const MAX_LUT_SIZE = 65
/** 16-bit values cover 0 to 1. */
const FULL = 65535

function toBase64(values: Uint16Array): string {
  const bytes = new Uint8Array(values.length * 2)
  const view = new DataView(bytes.buffer)
  values.forEach((value, i) => view.setUint16(i * 2, value, true))
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

/** The table as 0 to 1 numbers, three per point. */
export function lutValues({ data }: Lut): Float32Array {
  const binary = atob(data)
  const values = new Float32Array(binary.length / 2)
  for (let i = 0; i < values.length; i++) values[i] = (binary.charCodeAt(i * 2) | (binary.charCodeAt(i * 2 + 1) << 8)) / FULL
  return values
}

/** Length of the base64 text for a table of a size. */
export const lutDataLength = (size: number): number => Math.ceil((size ** 3 * 6) / 3) * 4

export function parseCube(text: string, name: string): Lut {
  let size = 0
  let domainMin: Lut['domainMin'] = [0, 0, 0]
  let domainMax: Lut['domainMax'] = [1, 1, 1]
  const numbers: number[] = []
  const triple = (words: string[]): [number, number, number] => {
    const values = words.map(Number)
    if (values.length !== 3 || !values.every(Number.isFinite)) throw new Error('This .cube file has a line that is not three numbers')
    return values as [number, number, number]
  }
  for (const line of text.split(/\r?\n/)) {
    const words = line.trim().split(/\s+/)
    const first = words[0]
    if (!first || first.startsWith('#') || first === 'TITLE') continue
    if (first === 'LUT_1D_SIZE') throw new Error('Only 3D LUTs are supported, and this is a 1D one')
    if (first === 'LUT_3D_SIZE') size = Number(words[1])
    else if (first === 'DOMAIN_MIN') domainMin = triple(words.slice(1))
    else if (first === 'DOMAIN_MAX') domainMax = triple(words.slice(1))
    else if (/^[-+.\d]/.test(first)) numbers.push(...triple(words))
  }
  if (!Number.isInteger(size) || size < 2 || size > MAX_LUT_SIZE) {
    throw new Error(`A .cube file needs a 3D size from 2 to ${MAX_LUT_SIZE}`)
  }
  if (numbers.length !== size ** 3 * 3) throw new Error(`This .cube file should have ${size ** 3} colours, but has ${numbers.length / 3}`)
  if (domainMin.some((low, i) => domainMax[i] <= low)) throw new Error('This .cube file has an empty input range')
  const values = Uint16Array.from(numbers, (v) => Math.round(Math.min(1, Math.max(0, v)) * FULL))
  return { id: crypto.randomUUID(), name, size, domainMin, domainMax, data: toBase64(values) }
}
