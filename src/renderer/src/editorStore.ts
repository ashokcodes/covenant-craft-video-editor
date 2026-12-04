import { create } from 'zustand'
import type { MediaInfo } from '../../model/protocol'
import { type Sequence, frameCount, frameIndex, sequenceEnd } from '../../model/sequence'
import { type MediaItem, useLibrary } from './libraryStore'
import { previewWorker } from './mediaService'
import { Player } from './player'
import { sequenceMedia } from './sequenceMedia'
import { useTimeline } from './timelineStore'

/** What the preview and inspector are showing. */
interface EditorState {
  /** Whether the preview is showing a file from the bin or the timeline. */
  mode: 'source' | 'sequence'
  item: MediaItem | null
  /** Details of the open video or audio file. */
  info: MediaInfo | null
  /** Time from the start of the file. */
  positionUs: number
  /** Playback speed: negative is reverse, zero is paused. */
  speed: number
  /** Frame the user asked for. */
  index: number
  /** Frame currently on screen, which can lag behind `index` while decoding. */
  shown: { index: number; timestampUs: number; bitmap: ImageBitmap } | null
  status: string
  busy: boolean
  show: (item: MediaItem) => Promise<void>
  clear: () => void
  /** Shows the timeline, at the playhead unless another time is given. */
  showSequence: (timeUs?: number) => void
  showFrame: (index: number) => Promise<void>
  step: (delta: number) => void
  /** Moves to a time, pausing playback. */
  seek: (positionUs: number) => void
  play: (speed: number) => void
  pause: () => void
  togglePlay: () => void
  /** J and L: starts playing in a direction, or doubles the speed if already going that way. */
  shuttle: (direction: 1 | -1) => void
}

let decoding = false
/** Bumped whenever the preview changes subject, so late results can be dropped. */
let generation = 0
const IDLE = 'Import media to begin (Ctrl+O, or drag files in).'
const MAX_SPEED = 4

/** Describes the timeline the same way as a file, so that transport controls work on both. */
const sequenceInfo = (sequence: Sequence): MediaInfo => ({
  hasVideo: true,
  width: sequence.width,
  height: sequence.height,
  frameCount: frameCount(sequence),
  startUs: 0,
  durationUs: sequenceEnd(sequence),
  videoCodec: null,
  audioCodec: null,
  audioDecodable: true,
  audioSampleRate: 48_000,
})
let player: Player | null = null
export const getPlayer = (): Player =>
  (player ??= new Player(previewWorker(), {
    onFrame: (frame) => {
      useEditor.getState().shown?.bitmap.close()
      useEditor.setState({ shown: frame, index: frame.index })
    },
    onPosition: (micros) => {
      const { info } = useEditor.getState()
      if (info) useEditor.setState({ positionUs: micros - info.startUs })
    },
    onEnd: () => useEditor.getState().pause(),
    onError: (error) => {
      useEditor.getState().pause()
      useEditor.setState({ status: `Playback failed: ${error.message}` })
    },
  }))

export const useEditor = create<EditorState>()((set, get) => ({
  mode: 'source',
  item: null,
  info: null,
  positionUs: 0,
  speed: 0,
  index: 0,
  shown: null,
  status: IDLE,
  busy: false,

  async show(item) {
    if (get().busy) return
    get().clear()
    const { details } = item
    if (!details) return
    const size = details.width ? `${details.width}×${details.height}, ` : ''
    const codecs = [details.videoCodec, details.audioCodec].filter(Boolean).join(' + ')
    set({ item, status: `${item.name}: ${size}${codecs || 'still image'}${item.converted ? ' (converted copy)' : ''}` })
    if (details.kind === 'image') return
    const current = generation
    set({ busy: true })
    try {
      const info = await previewWorker().call('open', { source: item.source })
      if (current !== generation) return
      set({ info })
      if (info.hasVideo) await get().showFrame(0)
    } catch (error) {
      set({ status: `Couldn't open ${item.name}: ${(error as Error).message}` })
    } finally {
      set({ busy: false })
    }
  },

  clear() {
    generation++
    player?.stop()
    get().shown?.bitmap.close()
    set({ mode: 'source', item: null, info: null, positionUs: 0, speed: 0, index: 0, shown: null, status: IDLE })
  },

  showSequence(timeUs) {
    if (get().mode !== 'sequence') {
      get().clear()
      set({ mode: 'sequence' })
    }
    generation++
    player?.stop()
    const { draft, history } = useTimeline.getState()
    const sequence = draft ?? history.present
    const media = sequenceMedia(useLibrary.getState().items)
    // The worker handles messages in order, so later frame requests see this sequence.
    void previewWorker().call('setSequence', { sequence, media })

    const time = timeUs ?? useTimeline.getState().playheadUs
    if (sequenceEnd(sequence) === 0) {
      get().shown?.bitmap.close()
      set({ info: null, shown: null, index: 0, speed: 0, positionUs: 0, status: 'The timeline is empty.' })
      return
    }
    const info = sequenceInfo(sequence)
    const index = Math.min(info.frameCount - 1, Math.max(0, frameIndex(sequence, time)))
    const missing = useLibrary.getState().items.filter((i) => i.missing).length
    const warning = missing ? `. ${missing} file(s) are missing: import them again to relink.` : ''
    set({ info, speed: 0, status: `Timeline: ${info.width}×${info.height}, ${+sequence.fps.toFixed(3)} fps${warning}` })
    void get().showFrame(index)
  },
  /** Shows the most recently requested frame, skipping any superseded while decoding. */
  async showFrame(target) {
    // Seeking while playing stops playback.
    if (get().speed !== 0) {
      player?.stop()
      set({ speed: 0 })
    }
    set({ index: target })
    if (decoding) return
    decoding = true
    try {
      let done = ''
      while (get().info?.hasVideo && get().speed === 0 && done !== `${generation}:${get().index}`) {
        done = `${generation}:${get().index}`
        const current = generation
        try {
          const type = get().mode === 'sequence' ? 'sequenceFrame' : 'frame'
          const frame = await previewWorker().call(type, { index: get().index })
          // Playback may have started, or the file changed, while this was decoding.
          if (current !== generation || get().speed !== 0) {
            frame.bitmap.close()
            continue
          }
          get().shown?.bitmap.close()
          set({ shown: frame, positionUs: frame.timestampUs - get().info!.startUs })
        } catch (error) {
          if (current === generation) set({ status: `Seek failed: ${(error as Error).message}` })
        }
      }
    } finally {
      decoding = false
    }
  },

  step(delta) {
    get().pause()
    const { info, index, showFrame } = get()
    if (!info?.hasVideo) return
    void showFrame(Math.min(info.frameCount - 1, Math.max(0, index + delta)))
  },

  seek(positionUs) {
    get().pause()
    const { info } = get()
    if (info && !info.hasVideo) set({ positionUs: Math.min(info.durationUs, Math.max(0, positionUs)) })
  },

  play(speed) {
    const { info, busy, shown, index, positionUs } = get()
    if (!info || busy) return
    let from: number
    if (info.hasVideo) {
      if (!shown) return
      // Playing from the last frame starts over; reversing from the first starts at the end.
      if (speed > 0 && index >= info.frameCount - 1) from = info.startUs
      else if (speed < 0 && index <= 0) from = info.startUs + info.durationUs - 1
      else from = get().speed === 0 ? shown.timestampUs : info.startUs + positionUs
    } else {
      if (speed > 0 && positionUs >= info.durationUs) from = info.startUs
      else if (speed < 0 && positionUs <= 0) from = info.startUs + info.durationUs
      else from = info.startUs + positionUs
    }
    set({ speed })
    void getPlayer().play(info, from, speed, get().mode === 'sequence' ? 'sequenceStream' : 'streamStart')
  },

  pause() {
    if (get().speed === 0) return
    player?.stop()
    set({ speed: 0 })
    // Redraws the frame at full resolution (reverse playback uses reduced size).
    if (get().info?.hasVideo) void get().showFrame(get().shown?.index ?? get().index)
  },

  togglePlay() {
    if (get().speed === 0) get().play(1)
    else get().pause()
  },

  shuttle(direction) {
    const { speed } = get()
    const sameWay = Math.sign(speed) === direction
    get().play(sameWay ? direction * Math.min(MAX_SPEED, Math.abs(speed) * 2) : direction)
  },

}))

// In timeline mode the playhead follows whatever the preview shows.
useEditor.subscribe((state, previous) => {
  if (state.mode === 'sequence' && state.info && state.positionUs !== previous.positionUs) {
    useTimeline.setState({ playheadUs: state.positionUs })
  }
})
