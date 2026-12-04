/**
 * Self-test of real-time playback. The test clip shows each frame's number and beeps at the start
 * of every second, so picture and sound can be compared while the player runs. Audio is captured
 * instead of being sent to the speakers.
 */
import type { Frame, MediaInfo } from '../../model/protocol'
import type { MediaClient } from './mediaClient'
import { Player } from './player'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

interface Run {
  /** File seconds reached when the run was stopped. */
  reached: number
  frames: number
  dropped: number
  wrongFrames: number
  outOfOrder: number
  /** For each beep heard: how far the picture lagged the sound, in milliseconds. */
  syncMs: { beep: number; lag: number }[]
  error?: string
}

export async function testPlayback(client: MediaClient, info: MediaInfo, readFrameNumber: (b: ImageBitmap) => number) {
  const frames: { index: number; seconds: number; heardAt: number }[] = []
  const beeps: number[] = []
  let reached = 0
  let wrongFrames = 0
  let error: string | undefined

  const player: Player = new Player(client, {
    onFrame(frame: Frame) {
      frames.push({ index: frame.index, seconds: frame.timestampUs / 1e6, heardAt: context.currentTime - player.latency })
      if (readFrameNumber(frame.bitmap) !== frame.index) wrongFrames++
      frame.bitmap.close()
    },
    onPosition: (micros) => (reached = micros / 1e6),
    onEnd() {},
    onError: (e) => (error = e.message),
  })
  const { context, output } = player.audioGraph(info.audioSampleRate ?? 48_000)
  await context.audioWorklet.addModule(new URL('tap.worklet.js', document.baseURI).href)
  const tap = new AudioWorkletNode(context, 'beep-tap')
  tap.port.onmessage = ({ data }: MessageEvent<number>) => beeps.push(data)
  output.disconnect()
  output.connect(tap)
  tap.connect(context.destination)

  const run = async (fromSeconds: number, speed: number, ms: number): Promise<Run> => {
    frames.length = 0
    beeps.length = 0
    wrongFrames = 0
    error = undefined
    const droppedBefore = player.dropped
    await player.play(info, Math.round(fromSeconds * 1e6), speed)
    await sleep(ms)
    player.stop()
    // Offset between context time and file time, as seen by the picture.
    const offsets = frames.map((f) => f.heardAt - f.seconds / speed).sort((a, b) => a - b)
    const video = offsets[offsets.length >> 1]
    const first = Math.ceil(fromSeconds + 0.05)
    return {
      reached,
      frames: frames.length,
      dropped: player.dropped - droppedBefore,
      wrongFrames,
      outOfOrder: frames.filter((f, i) => i > 0 && (f.index - frames[i - 1].index) * speed <= 0).length,
      syncMs: speed === 1 ? beeps.map((at, i) => ({ beep: first + i, lag: Math.round((video - (at - (first + i))) * 1000) })) : [],
      error,
    }
  }

  return {
    latencyMs: Math.round(player.latency * 1000),
    forward: await run(0, 1, 6000),
    afterSeek: await run(10.4, 1, 3000),
    double: await run(2, 2, 2000),
    reverse: await run(10, -1, 3000),
  }
}
