/**
 * Self-test of timeline playback: two cuts out of order from the numbered clip, with a third laid
 * over them on V2. Every frame's number is checked, and the beeps are timed across the cuts.
 */
import type { MediaInfo } from '../../model/protocol'
import { type Clip, DEFAULT_PROPS, type Sequence, emptySequence, frameTime } from '../../model/sequence'
import type { MediaClient } from './mediaClient'
import { Player } from './player'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Source frame that should be visible on each timeline frame. */
const expected = (k: number) => (k < 90 ? 300 + k : k >= 120 && k < 150 ? 450 + k - 120 : 60 + k - 90)
/** Timeline times of the beeps that should be heard. */
const BEEPS = [0.99, 1.99, 2.99, 4.001, 5.001]

export async function testSequence(client: MediaClient, file: Blob, info: MediaInfo, readFrameNumber: (b: ImageBitmap) => number) {
  const sequence: Sequence = { ...emptySequence(), width: info.width, height: info.height, fps: 30000 / 1001 }
  const at = (frame: number) => frameTime(sequence, frame)
  const clip = (id: string, start: number, length: number, source: number): Clip => ({
    id,
    mediaId: 'numbered',
    start: at(start),
    duration: at(start + length) - at(start),
    offset: at(source),
    sourceDuration: info.durationUs,
    linkId: null,
    props: { ...DEFAULT_PROPS },
  })
  const put = (name: string, clips: Clip[]) => (sequence.tracks.find((t) => t.name === name)!.clips = clips)
  put('V1', [clip('v-a', 0, 90, 300), clip('v-b', 90, 90, 60)])
  put('V2', [clip('overlay', 120, 30, 450)])
  put('A1', [clip('a-a', 0, 90, 300), clip('a-b', 90, 90, 60)])
  await client.call('setSequence', { sequence, media: [{ id: 'numbered', kind: 'video', source: file }] })

  const wrongSeeks: { frame: number; expected: number; got: number }[] = []
  for (const k of [0, 1, 89, 90, 91, 119, 120, 121, 149, 150, 179, 45, 100, 0]) {
    const frame = await client.call('sequenceFrame', { index: k })
    const got = readFrameNumber(frame.bitmap)
    frame.bitmap.close()
    if (got !== expected(k)) wrongSeeks.push({ frame: k, expected: expected(k), got })
  }

  const frames: { index: number; seconds: number; heardAt: number }[] = []
  const heard: number[] = []
  const wrong: { frame: number; got: number }[] = []
  let ended = false
  let reached = 0
  let error: string | undefined
  const player: Player = new Player(client, {
    onFrame(frame) {
      frames.push({ index: frame.index, seconds: frame.timestampUs / 1e6, heardAt: context.currentTime - player.latency })
      const got = readFrameNumber(frame.bitmap)
      if (got !== expected(frame.index)) wrong.push({ frame: frame.index, got })
      frame.bitmap.close()
    },
    onPosition: (micros) => (reached = micros / 1e6),
    onEnd: () => (ended = true),
    onError: (e) => (error = e.message),
  })
  const { context, output } = player.audioGraph(48_000)
  await context.audioWorklet.addModule(new URL('tap.worklet.js', document.baseURI).href)
  const tap = new AudioWorkletNode(context, 'beep-tap')
  tap.port.onmessage = ({ data }: MessageEvent<number>) => heard.push(data)
  output.disconnect()
  output.connect(tap)
  tap.connect(context.destination)

  const playInfo: MediaInfo = { ...info, startUs: 0, durationUs: at(180), frameCount: 180, audioSampleRate: 48_000 }
  await player.play(playInfo, 0, 1, 'sequenceStream')
  for (let waited = 0; !ended && waited < 12_000; waited += 100) await sleep(100)
  player.stop()

  const offsets = frames.map((f) => f.heardAt - f.seconds).sort((a, b) => a - b)
  const video = offsets[offsets.length >> 1]
  // Match each expected beep with what was heard closest to it.
  const sync = BEEPS.map((beep) => {
    const lags = heard.map((time) => video - (time - beep))
    const lag = lags.sort((a, b) => Math.abs(a) - Math.abs(b))[0]
    return { beep, lag: lag === undefined ? null : Math.round(lag * 1000) }
  })
  const forward = { ended, reached, frames: frames.length, dropped: player.dropped, wrong: [...wrong], sync, error }

  frames.length = 0
  wrong.length = 0
  await player.play(playInfo, at(160), -1, 'sequenceStream')
  await sleep(3000)
  player.stop()
  const reverse = {
    frames: frames.length,
    lowest: Math.min(...frames.map((f) => f.index)),
    wrong: [...wrong],
    outOfOrder: frames.filter((f, i) => i > 0 && f.index >= frames[i - 1].index).length,
    error,
  }
  return { wrongSeeks, forward, reverse }
}
