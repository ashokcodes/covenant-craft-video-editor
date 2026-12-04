/**
 * End-to-end check, run by `npm run selftest`. The test clip draws each frame's number
 * as ten black or white vertical stripes (least significant bit on the left).
 */
import { MediaClient } from './mediaClient'
import { testCompositing } from './selfTestCompositing'
import { testExport } from './selfTestExport'
import { testPlayback } from './selfTestPlayback'
import { testSequence } from './selfTestSequence'
import { runSystemCheck } from './systemCheck'

const BITS = 10

function readFrameNumber(bitmap: ImageBitmap): number {
  // One pixel per stripe keeps this cheap enough to run on every frame during playback.
  const context = new OffscreenCanvas(BITS, 1).getContext('2d', { willReadFrequently: true })!
  context.drawImage(bitmap, 0, 0, BITS, 1)
  const pixels = context.getImageData(0, 0, BITS, 1).data
  let value = 0
  for (let bit = 0; bit < BITS; bit++) {
    if (pixels[bit * 4 + 1] > 127) value |= 1 << bit
  }
  return value
}

export async function runSelfTest(input: Uint8Array<ArrayBuffer>): Promise<void> {
  const client = new MediaClient()
  const report: Record<string, unknown> = {}
  let exported: ArrayBuffer | null = null
  try {
    report.versions = window.api.versions
    report.checks = await runSystemCheck()

    const info = await client.call('open', { source: new Blob([input]) })
    report.info = info

    // Forwards, backwards, long jumps, neighbours and both ends of the file.
    const last = info.frameCount - 1
    const targets = [0, 1, 2, 47, 48, 49, 300, 299, 298, 17, last, last - 1, 123, 124, 5, 0]
    for (let i = 0; i < 40; i++) targets.push((i * 211 + 37) % info.frameCount)
    const wrong: { requested: number; got: number }[] = []
    const startedAt = performance.now()
    for (const index of targets) {
      const frame = await client.call('frame', { index })
      const got = readFrameNumber(frame.bitmap)
      frame.bitmap.close()
      if (got !== index) wrong.push({ requested: index, got })
    }
    report.seek = { tested: targets.length, wrong, averageMs: Math.round((performance.now() - startedAt) / targets.length) }

    report.playback = await testPlayback(client, info, readFrameNumber)
    report.sequence = await testSequence(client, new Blob([input]), info, readFrameNumber)

    report.compositing = await testCompositing(client, new Blob([input]))

    const startIndex = 100
    const written = await testExport(client, new Blob([input]), info, startIndex)
    exported = written.data
    report.export = { startIndex, ...written.result }
  } catch (error) {
    report.error = error instanceof Error ? (error.stack ?? error.message) : String(error)
  } finally {
    client.dispose()
    // Give React a moment to paint the system check before the screenshot.
    await new Promise((resolve) => setTimeout(resolve, 500))
    await window.api.selfTestDone(report, exported)
  }
}
