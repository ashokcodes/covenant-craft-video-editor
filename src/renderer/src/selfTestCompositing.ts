/** Self-test of layering, colour, fades, dissolves and mixing, using flat colours and the beeps. */
import { type Clip, type ClipProps, DEFAULT_PROPS, type Sequence, emptySequence } from '../../model/sequence'
import type { MediaClient } from './mediaClient'

const S = 1_000_000

async function flat(color: string): Promise<Blob> {
  const canvas = new OffscreenCanvas(640, 360)
  const context = canvas.getContext('2d')!
  context.fillStyle = color
  context.fillRect(0, 0, 640, 360)
  return canvas.convertToBlob()
}

function clip(mediaId: string, start: number, duration: number, props: Partial<ClipProps> = {}, sourceDuration: number | null = null): Clip {
  return { id: crypto.randomUUID(), mediaId, start, duration, offset: 0, sourceDuration, linkId: null, props: { ...DEFAULT_PROPS, ...props } }
}

function build(tracks: Record<string, Clip[]>): Sequence {
  const sequence = { ...emptySequence(), width: 640, height: 360, fps: 30 }
  for (const [name, clips] of Object.entries(tracks)) sequence.tracks.find((t) => t.name === name)!.clips = clips
  return sequence
}

export async function testCompositing(client: MediaClient, file: Blob) {
  const media = [
    { id: 'red', kind: 'image' as const, source: await flat('#c80000') },
    { id: 'blue', kind: 'image' as const, source: await flat('#0000c8') },
    { id: 'numbered', kind: 'video' as const, source: file },
  ]
  const failures: string[] = []

  /** Renders one frame and compares the colour at some points. */
  async function look(name: string, sequence: Sequence, time: number, points: [number, number, number[]][]) {
    await client.call('setSequence', { sequence, media })
    const { bitmap } = await client.call('sequenceFrame', { index: Math.round((time / S) * sequence.fps) })
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!
    context.drawImage(bitmap, 0, 0)
    bitmap.close()
    for (const [x, y, wanted] of points) {
      const got = [...context.getImageData(x, y, 1, 1).data.slice(0, 3)]
      if (got.some((v, i) => Math.abs(v - wanted[i]) > 6)) failures.push(`${name} at ${x},${y}: ${got} instead of ${wanted}`)
    }
  }

  const under = clip('red', 0, 4 * S)
  const over = (props: Partial<ClipProps>) => build({ V1: [under], V2: [clip('blue', 0, 4 * S, props)] })
  const red = [200, 0, 0]
  const blue = [0, 0, 200]
  const half = [100, 0, 100]
  await look('covering', over({}), S, [[320, 180, blue]])
  await look('half size', over({ scale: 0.5 }), S, [[320, 180, blue], [100, 50, red], [170, 100, blue], [150, 80, red]])
  await look('moved', over({ scale: 0.5, x: 160, y: 90 }), S, [[480, 270, blue], [200, 100, red]])
  await look('see-through', over({ opacity: 0.5 }), S, [[320, 180, half]])
  await look('fading in', over({ fadeIn: 2 * S }), S, [[320, 180, half]])
  await look('fading out', over({ fadeOut: 2 * S }), 3 * S, [[320, 180, half]])
  await look('grey', build({ V1: [clip('red', 0, S, { saturation: 0 })] }), 0, [[320, 180, [43, 43, 43]]])
  await look('brighter', build({ V1: [clip('red', 0, S, { brightness: 0.2 })] }), 0, [[320, 180, [251, 51, 51]]])
  await look('flat contrast', build({ V1: [clip('red', 0, S, { contrast: 0 })] }), 0, [[320, 180, [128, 128, 128]]])
  const dissolve = build({ V1: [clip('red', 0, 2 * S), clip('blue', 2 * S, 2 * S, { dissolve: S })] })
  await look('dissolve', dissolve, 2.5 * S, [[320, 180, half]])
  await look('after dissolve', dissolve, 3.5 * S, [[320, 180, blue]])
  await look('gap', build({ V1: [clip('red', S, S)] }), 0, [[320, 180, [0, 0, 0]]])

  /** The loudest sample in a stretch of the mix. */
  async function level(sequence: Sequence, from: number, to: number): Promise<number> {
    await client.call('setSequence', { sequence, media })
    const stream = await client.call('sequenceStream', { fromUs: from, reverse: false })
    let loudest = 0
    for (;;) {
      const chunk = await client.call('streamAudio', { stream })
      if (!chunk || chunk.timestampUs >= to) break
      for (const value of chunk.channels[0]) loudest = Math.max(loudest, Math.abs(value))
    }
    await client.call('streamStop', { stream })
    return loudest
  }
  const sound = (props: Partial<ClipProps>) => clip('numbered', 0, 4 * S, props, 20 * S)
  // Beeps start at every second and last a tenth of one.
  const full = await level(build({ A1: [sound({})] }), S, 1.2 * S)
  const expect = async (name: string, sequence: Sequence, ratio: number, from = S) => {
    const got = (await level(sequence, from, from + 0.2 * S)) / full
    if (Math.abs(got - ratio) > 0.08) failures.push(`${name}: level ${got.toFixed(2)} instead of ${ratio}`)
  }
  if (full < 0.5) failures.push(`the beep is too quiet to measure: ${full}`)
  await expect('half volume', build({ A1: [sound({ volume: 0.5 })] }), 0.5)
  await expect('two tracks', build({ A1: [sound({ volume: 0.5 })], A2: [sound({ volume: 0.25 })] }), 0.75)
  await expect('fade in', build({ A1: [sound({ fadeIn: 2 * S })] }), 0.53)
  // The outgoing clip keeps playing from its source while the incoming one rises.
  const crossfade = build({ A1: [{ ...sound({}), duration: S }, { ...sound({ dissolve: 2 * S }), start: S, duration: 2 * S, offset: S }] })
  await expect('crossfade', crossfade, 1)

  const waves = await client.call('waveform', { source: file })
  const loud = [...waves.peaks.slice(50, 55)]
  const quiet = [...waves.peaks.slice(70, 90)]
  if (Math.min(...loud) < 0.5 || Math.max(...quiet) > 0.05) failures.push('the waveform does not follow the beeps')
  return { failures }
}
