/** All times in the model are integer microseconds. */
export const MICROS_PER_SECOND = 1_000_000

export const toMicros = (seconds: number): number => Math.round(seconds * MICROS_PER_SECOND)

/** HH:MM:SS.mmm */
export function formatTime(micros: number): string {
  const totalMs = Math.floor(micros / 1000)
  const pad = (value: number, width = 2) => String(value).padStart(width, '0')
  const hours = Math.floor(totalMs / 3_600_000)
  const minutes = Math.floor(totalMs / 60_000) % 60
  const seconds = Math.floor(totalMs / 1000) % 60
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}.${pad(totalMs % 1000, 3)}`
}
