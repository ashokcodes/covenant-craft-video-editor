/**
 * Carries out the editing tools on a timeline. Input comes from a model, so everything is
 * checked, and mistakes are explained in words it can act on.
 */
import {
  type Clip,
  type ClipProps,
  DEFAULT_PROPS,
  type Sequence,
  type SourceMedia,
  type Title,
  type Track,
  addMedia,
  addTitle,
  addTrack,
  allClips,
  appendTime,
  clipEnd,
  deleteClips,
  moveClips,
  rippleDelete,
  sequenceEnd,
  setProps,
  setTitle,
  snapToFrame,
  splitAt,
  trimClip,
} from './sequence'

export interface BinFile extends SourceMedia {
  name: string
}

export interface EditState {
  sequence: Sequence
  media: BinFile[]
  playheadUs: number
  selection: string[]
}

export interface EditResult {
  sequence?: Sequence
  playheadUs?: number
  selection?: string[]
  reply: string
}

type Args = Record<string, unknown>

const seconds = (micros: number) => Math.round(micros / 1000) / 1000
const micros = (value: number) => Math.round(value * 1e6)

function optionalNumber(args: Args, key: string): number | undefined {
  const value = args[key]
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${key} must be a number`)
  return value
}

function requiredNumber(args: Args, key: string): number {
  const value = optionalNumber(args, key)
  if (value === undefined) throw new Error(`${key} is required`)
  return value
}

/** A time on the timeline, in microseconds. */
function time(args: Args, key: string): number {
  const value = requiredNumber(args, key)
  if (value < 0 || value > 24 * 3600) throw new Error(`${key} is out of range`)
  return micros(value)
}

function optionalText(args: Args, key: string): string | undefined {
  const value = args[key]
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw new Error(`${key} must be text`)
  return value
}

function requiredText(args: Args, key: string): string {
  const value = optionalText(args, key)
  if (value === undefined) throw new Error(`${key} is required`)
  return value
}

function find(sequence: Sequence, id: string): { clip: Clip; track: Track } {
  for (const track of sequence.tracks) {
    const clip = track.clips.find((c) => c.id === id)
    if (clip) return { clip, track }
  }
  throw new Error(`There is no clip ${id}. Call get_timeline for current ids.`)
}

function clipIds(sequence: Sequence, args: Args, key = 'clip_ids'): string[] {
  const value = args[key]
  if (!Array.isArray(value) || value.length === 0) throw new Error(`${key} must be a list of clip ids`)
  return value.map((id) => find(sequence, String(id)).clip.id)
}

function file(media: BinFile[], id: string): BinFile {
  const found = media.find((m) => m.id === id)
  if (!found) throw new Error(`There is no ready media file ${id}. Call get_timeline for the list.`)
  return found
}

function trackNamed(sequence: Sequence, name: string): Track {
  const found = sequence.tracks.find((t) => t.name.toLowerCase() === name.toLowerCase())
  if (!found) throw new Error(`There is no track ${name}. Tracks: ${sequence.tracks.map((t) => t.name).join(', ')}`)
  return found
}

function color(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  if (!/^#[0-9a-f]{6}$/i.test(value)) throw new Error('color must look like #ff8800')
  return value.toLowerCase()
}

function describeClip(clip: Clip, media: BinFile[]) {
  const changed = Object.fromEntries(
    (Object.keys(DEFAULT_PROPS) as (keyof ClipProps)[])
      .filter((key) => clip.props[key] !== DEFAULT_PROPS[key])
      .map((key) => {
        const isTime = key === 'fadeIn' || key === 'fadeOut' || key === 'dissolve'
        const name = key === 'fadeIn' ? 'fade_in' : key === 'fadeOut' ? 'fade_out' : key
        return [name, isTime ? seconds(clip.props[key]) : clip.props[key]]
      }),
  )
  return {
    id: clip.id,
    ...(clip.title ? { title: clip.title } : { media_id: clip.mediaId, name: media.find((m) => m.id === clip.mediaId)?.name }),
    start: seconds(clip.start),
    end: seconds(clipEnd(clip)),
    ...(clip.sourceDuration !== null && { source_start: seconds(clip.offset) }),
    ...(clip.linkId && { link: clip.linkId }),
    ...(Object.keys(changed).length && { settings: changed }),
  }
}

export function describeTimeline({ sequence, media, playheadUs, selection }: EditState): string {
  return JSON.stringify({
    width: sequence.width,
    height: sequence.height,
    fps: +sequence.fps.toFixed(3),
    duration: seconds(sequenceEnd(sequence)),
    playhead: seconds(playheadUs),
    selected_clip_ids: selection,
    track_order: 'video tracks listed top first; a higher track covers a lower one',
    tracks: sequence.tracks.map((t) => ({ name: t.name, kind: t.kind, clips: t.clips.map((c) => describeClip(c, media)) })),
    media_bin: media.map((m) => ({
      id: m.id,
      name: m.name,
      kind: m.kind,
      ...(m.kind !== 'image' && { duration: seconds(m.durationUs) }),
      ...(m.width && { width: m.width, height: m.height }),
      has_audio: m.hasAudio || m.kind === 'audio',
    })),
  })
}

/** Removes time ranges from every track and closes the gaps. */
export function cutRanges(sequence: Sequence, ranges: [number, number][]): Sequence {
  const merged: [number, number][] = []
  for (const [from, to] of ranges.map(([a, b]) => [snapToFrame(sequence, a), snapToFrame(sequence, b)]).sort((a, b) => a[0] - b[0])) {
    if (to <= from) continue
    const last = merged.at(-1)
    if (last && from <= last[1]) last[1] = Math.max(last[1], to)
    else merged.push([from, to])
  }
  let result = sequence
  // Later ranges first, so that earlier times stay valid.
  for (const [from, to] of merged.reverse()) {
    result = splitAt(splitAt(result, from), to)
    // Half a frame of slack: clip edges need not fall exactly on frames.
    const slack = 500_000 / result.fps
    const inside = (c: Clip) => c.start >= from - slack && clipEnd(c) <= to + slack
    const later = (c: Clip) => c.start >= to - slack
    if (!allClips(result).some((c) => inside(c) || later(c))) continue
    result = {
      ...result,
      tracks: result.tracks.map((t) => ({
        ...t,
        clips: t.clips.filter((c) => !inside(c)).map((c) => (later(c) ? { ...c, start: Math.max(0, c.start - (to - from)) } : c)),
      })),
    }
  }
  return result
}

const PROPERTY_NAMES: Record<string, keyof ClipProps> = {
  x: 'x',
  y: 'y',
  scale: 'scale',
  opacity: 'opacity',
  volume: 'volume',
  brightness: 'brightness',
  contrast: 'contrast',
  saturation: 'saturation',
  fade_in: 'fadeIn',
  fade_out: 'fadeOut',
  dissolve: 'dissolve',
}

const changedOr = (before: Sequence, after: Sequence, done: string): EditResult =>
  after === before
    ? { reply: 'Nothing changed: the timeline already is that way, or the limits of the clips did not allow it.' }
    : { sequence: after, reply: `${done} The timeline is now ${seconds(sequenceEnd(after))} s long.` }

/** Runs one of the tools that only needs the timeline. */
export function runEdit(state: EditState, name: string, args: Args): EditResult {
  const { sequence, media } = state
  switch (name) {
    case 'get_timeline':
      return { reply: describeTimeline(state) }

    case 'add_clip': {
      const source = file(media, requiredText(args, 'media_id'))
      const trackName = optionalText(args, 'track')
      const at = args.at === undefined || args.at === null ? appendTime(sequence, source.kind) : time(args, 'at')
      const added = addMedia(sequence, source, at, trackName ? trackNamed(sequence, trackName).id : undefined)
      const clips = allClips(added.sequence).filter((c) => added.ids.includes(c.id))
      return {
        sequence: added.sequence,
        selection: added.ids,
        reply: `Added ${JSON.stringify(clips.map((c) => describeClip(c, media)))}`,
      }
    }

    case 'move_clip': {
      const { clip, track } = find(sequence, requiredText(args, 'clip_id'))
      const delta = args.start === undefined || args.start === null ? 0 : snapToFrame(sequence, time(args, 'start')) - clip.start
      const trackName = optionalText(args, 'track')
      let shift = 0
      if (trackName) {
        const target = trackNamed(sequence, trackName)
        if (target.kind !== track.kind) throw new Error(`${target.name} is not a ${track.kind} track`)
        const same = sequence.tracks.filter((t) => t.kind === track.kind)
        shift = same.indexOf(target) - same.indexOf(track)
      }
      return changedOr(sequence, moveClips(sequence, [clip.id], delta, track.kind, shift), 'Moved.')
    }

    case 'trim_clip': {
      const id = find(sequence, requiredText(args, 'clip_id')).clip.id
      let next = sequence
      for (const edge of ['start', 'end'] as const) {
        if (args[edge] !== undefined && args[edge] !== null) next = trimClip(next, id, edge, snapToFrame(next, time(args, edge)))
      }
      if (next === sequence) return changedOr(sequence, next, '')
      return { sequence: next, reply: `The clip is now ${JSON.stringify(describeClip(find(next, id).clip, media))}` }
    }

    case 'split': {
      const chosen = args.clip_ids === undefined || args.clip_ids === null ? undefined : clipIds(sequence, args)
      return changedOr(sequence, splitAt(sequence, time(args, 'at'), chosen), 'Split. Call get_timeline for the new ids.')
    }

    case 'delete_clips': {
      const chosen = clipIds(sequence, args)
      return changedOr(sequence, (args.ripple === true ? rippleDelete : deleteClips)(sequence, chosen), 'Deleted.')
    }

    case 'cut_ranges': {
      const ranges = args.ranges
      const valid = (r: unknown) => Array.isArray(r) && r.length === 2 && r.every((v) => Number.isFinite(v) && v >= 0) && r[1] > r[0]
      if (!Array.isArray(ranges) || ranges.length === 0 || !ranges.every(valid)) {
        throw new Error('ranges must be a list of [from, to] pairs in seconds, with to after from')
      }
      const next = cutRanges(sequence, (ranges as [number, number][]).map(([a, b]) => [micros(a), micros(b)]))
      return changedOr(sequence, next, 'Removed those ranges. Clip ids and times have changed.')
    }

    case 'set_properties': {
      const chosen = clipIds(sequence, args)
      const change: Partial<ClipProps> = {}
      for (const [argument, key] of Object.entries(PROPERTY_NAMES)) {
        const value = optionalNumber(args, argument)
        if (value === undefined) continue
        change[key] = key === 'fadeIn' || key === 'fadeOut' || key === 'dissolve' ? micros(value) : value
      }
      if (Object.keys(change).length === 0) throw new Error('Give at least one setting to change')
      const next = setProps(sequence, chosen, change)
      if (next === sequence) return changedOr(sequence, next, '')
      return { sequence: next, reply: `Now ${JSON.stringify(chosen.map((id) => describeClip(find(next, id).clip, media)))}` }
    }

    case 'add_title': {
      const added = addTitle(sequence, time(args, 'at'))
      let next = added.sequence
      const style: Partial<Title> = { text: requiredText(args, 'text') }
      const size = optionalNumber(args, 'size')
      if (size !== undefined) style.size = Math.min(0.5, Math.max(0.02, size))
      if (optionalText(args, 'color')) style.color = color(optionalText(args, 'color'))
      next = setTitle(next, added.id, style)
      const duration = optionalNumber(args, 'duration')
      if (duration !== undefined) next = trimClip(next, added.id, 'end', find(next, added.id).clip.start + micros(duration))
      const x = optionalNumber(args, 'x')
      const y = optionalNumber(args, 'y')
      next = setProps(next, [added.id], { ...(x !== undefined && { x }), ...(y !== undefined && { y }) })
      return { sequence: next, selection: [added.id], reply: `Added ${JSON.stringify(describeClip(find(next, added.id).clip, media))}` }
    }

    case 'edit_title': {
      const { clip } = find(sequence, requiredText(args, 'clip_id'))
      if (!clip.title) throw new Error('That clip is not a title')
      const change: Partial<Title> = {}
      const words = optionalText(args, 'text')
      const size = optionalNumber(args, 'size')
      if (words !== undefined) change.text = words
      if (size !== undefined) change.size = Math.min(0.5, Math.max(0.02, size))
      if (optionalText(args, 'color')) change.color = color(optionalText(args, 'color'))
      return changedOr(sequence, setTitle(sequence, clip.id, change), 'Changed the title.')
    }

    case 'add_track': {
      if (args.kind !== 'video' && args.kind !== 'audio') throw new Error('kind must be video or audio')
      if (sequence.tracks.length >= 40) throw new Error('That is enough tracks')
      const next = addTrack(sequence, args.kind)
      const added = next.tracks.find((t) => !sequence.tracks.includes(t))!
      return { sequence: next, reply: `Added track ${added.name}.` }
    }

    case 'set_playhead':
      return { playheadUs: Math.min(time(args, 'at'), sequenceEnd(sequence)), reply: 'Moved the playhead.' }

    default:
      throw new Error(`There is no tool called ${name}`)
  }
}
