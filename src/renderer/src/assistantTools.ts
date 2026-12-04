/** Carries out a tool call from the assistant against what is open in the editor. */
import type { ToolContent, ToolReply } from '../../model/assistant'
import { type BinFile, type EditState, runEdit } from '../../model/assistantEdits'
import { type Region, measure } from '../../model/scopes'
import {
  DEFAULT_PROPS,
  type Sequence,
  addMedia,
  audioSpans,
  emptySequence,
  frameCount,
  frameIndex,
  gainAt,
  sequenceEnd,
} from '../../model/sequence'
import { useEditor } from './editorStore'
import { useLibrary } from './libraryStore'
import { MediaClient } from './mediaClient'
import { sequenceMedia } from './sequenceMedia'
import { useTimeline } from './timelineStore'
import { peaksFor } from './Waveform'

const PICTURE_WIDTH = 768

/** Frames are rendered apart from the preview, so looking doesn't disturb it. */
let viewer: MediaClient | null = null

const binFiles = (): BinFile[] =>
  useLibrary
    .getState()
    .items.filter((i) => i.status === 'ready')
    .map(({ id, name, details }) => ({
      id,
      name,
      kind: details!.kind,
      durationUs: details!.durationUs,
      width: details!.width,
      height: details!.height,
      fps: details!.fps,
      hasAudio: details!.audioCodec !== null,
    }))

function current(): EditState {
  const { history, playheadUs, selection } = useTimeline.getState()
  return { sequence: history.present, media: binFiles(), playheadUs, selection }
}

/** Renders one frame of a timeline. The caller closes the bitmap. */
async function render(sequence: Sequence, seconds: number) {
  if (sequenceEnd(sequence) === 0) throw new Error('There is nothing to look at: the timeline is empty')
  viewer ??= new MediaClient()
  await viewer.call('setSequence', { sequence, media: sequenceMedia(useLibrary.getState().items) })
  const index = Math.max(0, Math.min(frameCount(sequence) - 1, frameIndex(sequence, seconds * 1e6)))
  const { bitmap } = await viewer.call('sequenceFrame', { index })
  return { bitmap, time: (index / sequence.fps).toFixed(3) }
}

async function analyze(sequence: Sequence, args: Record<string, unknown>): Promise<string> {
  const region = args.region
  if (region !== undefined && region !== null && !(Array.isArray(region) && region.length === 4 && region.every(Number.isFinite))) {
    throw new Error('region must be [left, top, width, height] as fractions')
  }
  const { bitmap, time } = await render(sequence, numberOr(args.at, 0))
  const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d', { willReadFrequently: true })!
  context.drawImage(bitmap, 0, 0)
  bitmap.close()
  const { data, width, height } = context.getImageData(0, 0, context.canvas.width, context.canvas.height)
  return JSON.stringify({ at: +time, ...measure(data, width, height, (region as Region | null) ?? undefined) })
}

async function picture(sequence: Sequence, seconds: number): Promise<ToolContent[]> {
  const { bitmap, time } = await render(sequence, seconds)
  const scale = Math.min(1, PICTURE_WIDTH / bitmap.width)
  const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale))
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 })).arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return [
    { type: 'text', text: `Frame at ${time} s` },
    { type: 'image', data: btoa(binary), mimeType: 'image/jpeg' },
  ]
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/** Stretches of the timeline where nothing on the audio tracks is louder than the threshold. */
async function findQuiet(args: Record<string, unknown>): Promise<string> {
  const { sequence } = current()
  const threshold = Math.min(1, Math.max(0, numberOr(args.threshold, 0.03)))
  const shortest = Math.max(0.1, numberOr(args.min_seconds, 0.7))
  const step = 0.02
  const levels = new Float32Array(Math.ceil(sequenceEnd(sequence) / 1e6 / step))
  for (const span of audioSpans(sequence)) {
    const item = useLibrary.getState().items.find((i) => i.id === span.clip.mediaId)
    if (item?.status !== 'ready') throw new Error('Some sound on the timeline is not ready yet')
    const data = await peaksFor(item)
    const { start, offset } = span.clip
    for (let i = Math.floor(start / 1e6 / step); i < Math.min(levels.length, Math.ceil(span.to / 1e6 / step)); i++) {
      const time = (i + 0.5) * step * 1e6
      if (time < start || time >= span.to) continue
      const peak = data.peaks[Math.floor(((offset + time - start) / 1e6) * data.perSecond)] ?? 0
      levels[i] = Math.min(1, levels[i] + peak * gainAt(span, time))
    }
  }
  const quiet: [number, number][] = []
  let from = -1
  for (let i = 0; i <= levels.length; i++) {
    if (i < levels.length && levels[i] < threshold) {
      if (from < 0) from = i
    } else if (from >= 0) {
      if ((i - from) * step >= shortest) quiet.push([+(from * step).toFixed(2), +Math.min(i * step, sequenceEnd(sequence) / 1e6).toFixed(2)])
      from = -1
    }
  }
  return JSON.stringify({ quiet_ranges: quiet.slice(0, 500), count: quiet.length })
}

/** What a tool call did, in a few words for the user. */
export function summarize(name: string, args: Record<string, unknown>): string {
  const at = typeof args.at === 'number' ? ` at ${args.at} s` : ''
  const count = Array.isArray(args.clip_ids) ? ` ${args.clip_ids.length} clip(s)` : ''
  const labels: Record<string, string> = {
    get_timeline: 'Read the timeline',
    add_clip: `Added a clip${at}`,
    move_clip: 'Moved a clip',
    trim_clip: 'Trimmed a clip',
    split: `Split${at}`,
    delete_clips: `Deleted${count}`,
    cut_ranges: `Cut ${Array.isArray(args.ranges) ? args.ranges.length : ''} range(s)`,
    set_properties: `Adjusted${count}`,
    copy_grade: `Copied a look to${count}`,
    set_curve: `Set a curve on${count}`,
    set_mask: `Changed a mask on${count}`,
    analyze_frame: `Measured the frame${at}`,
    add_title: `Added the title “${String(args.text ?? '').slice(0, 40)}”${at}`,
    edit_title: 'Changed a title',
    add_track: `Added a ${String(args.kind)} track`,
    set_playhead: `Moved the playhead${at}`,
    view_frame: `Looked at the frame${at}`,
    view_media: 'Looked at a file',
    find_quiet: 'Listened for quiet stretches',
  }
  return labels[name] ?? name
}

export async function runTool(name: string, args: Record<string, unknown>): Promise<ToolReply> {
  // Anything half-done in the inspector is kept before the assistant builds on it.
  useTimeline.getState().commitDraft()
  const text = (value: string): ToolReply => ({ content: [{ type: 'text', text: value }] })
  if (name === 'view_frame') return { content: await picture(current().sequence, numberOr(args.at, 0)) }
  if (name === 'view_media') {
    const file = binFiles().find((m) => m.id === args.media_id)
    if (!file || file.kind === 'audio') throw new Error('There is no picture file with that id')
    const alone = addMedia(emptySequence(), file, 0).sequence
    for (const track of alone.tracks) track.clips = track.clips.map((c) => ({ ...c, props: { ...DEFAULT_PROPS } }))
    return { content: await picture(alone, numberOr(args.at, 0)) }
  }
  if (name === 'analyze_frame') return text(await analyze(current().sequence, args))
  if (name === 'find_quiet') return text(await findQuiet(args))

  const result = runEdit(current(), name, args)
  const timeline = useTimeline.getState()
  if (result.sequence) {
    const first = timeline.history.present.tracks.every((t) => t.clips.length === 0)
    useEditor.getState().pause()
    timeline.apply(result.sequence, result.selection)
    if (first) useTimeline.getState().fit()
  }
  if (result.playheadUs !== undefined) {
    useTimeline.setState({ playheadUs: result.playheadUs })
    useEditor.getState().showSequence(result.playheadUs)
  }
  return text(result.reply)
}
