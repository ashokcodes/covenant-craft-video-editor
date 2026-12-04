import { describe, expect, it } from 'vitest'
import { mostlyInterlaced } from '../src/main/interlace'

const line = (n: number, kind: string) => `[Parsed_showinfo_0 @ 0x1] n:${String(n).padStart(4)} pts:  0 fmt:yuv420p sar:1/1 s:1920x1080 i:${kind} iskey:0 type:P `

describe('interlace detection', () => {
  it('goes by most of the frames', () => {
    expect(mostlyInterlaced([line(0, 'T'), line(1, 'T'), line(2, 'P')].join('\n'))).toBe(true)
    expect(mostlyInterlaced([line(0, 'P'), line(1, 'P'), line(2, 'B')].join('\n'))).toBe(false)
    expect(mostlyInterlaced('')).toBe(false)
  })
})
