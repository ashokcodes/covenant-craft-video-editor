/** Output sizes offered for export. */
import type { Sequence } from './sequence'

export type SizeChoice = 'timeline' | '720p' | '1080p' | '4k'

const SHORT_SIDE: Record<Exclude<SizeChoice, 'timeline'>, number> = { '720p': 720, '1080p': 1080, '4k': 2160 }

/** H.264 needs even dimensions. */
const even = (value: number) => Math.max(2, Math.round(value / 2) * 2)

/** The named sizes set the shorter side, and the timeline's shape is kept. */
export function exportSize({ width, height }: Pick<Sequence, 'width' | 'height'>, choice: SizeChoice) {
  const scale = choice === 'timeline' ? 1 : SHORT_SIDE[choice] / Math.min(width, height)
  return { width: even(width * scale), height: even(height * scale) }
}
