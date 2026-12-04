/**
 * The timeline. Everything here is a pure function over immutable data, with times in integer
 * microseconds, so every edit can be undone by keeping the previous value.
 */
import { type CurveChannel, type Curves, MAX_MASKS, type Mask, type Point, cleanCurve } from './grade'
import type { Lut } from './lut'
import type { MediaKind } from './media'
import { MICROS_PER_SECOND } from './time'

export type TrackKind = 'video' | 'audio'

/** How a clip looks and sounds. Distances are in sequence pixels, times in microseconds. */
export interface ClipProps {
  /** Offset of the picture's centre from the centre of the frame. */
  x: number
  y: number
  /** 1 fits the picture inside the frame. */
  scale: number
  opacity: number
  volume: number
  /** -1 to 1, with 0 unchanged. */
  brightness: number
  /** 0 to 2, with 1 unchanged, as is saturation. */
  contrast: number
  saturation: number
  /** In stops, with 0 unchanged. */
  exposure: number
  /** -1 to 1: cooler to warmer, and green to magenta. */
  temperature: number
  tint: number
  /** -1 to 1, each lifting or lowering one part of the tonal range. */
  highlights: number
  shadows: number
  whites: number
  blacks: number
  /** Colour wheels for shadows (lift), midtones (gamma) and highlights (gain): a hue in degrees, how hard it pushes (0 to 1) and a level (-1 to 1). */
  liftHue: number
  liftAmount: number
  liftLevel: number
  gammaHue: number
  gammaAmount: number
  gammaLevel: number
  gainHue: number
  gainAmount: number
  gainLevel: number
  /** How much of the clip's lookup table is mixed in, 0 to 1. */
  lutAmount: number
  /** Strength of film grain, 0 to 1. */
  grain: number
  /** Width of a grain in sequence pixels. */
  grainSize: number
  /** 0 is soft and clumped, 1 is hard and fine. */
  grainRoughness: number
  /** 0 is grey grain, 1 is fully coloured. */
  grainColor: number
  /** Blur of everything that isn't a person, 0 (off) to 1. */
  blur: number
  /** How gradual the change from sharp to blurred is, 0 to 1. */
  blurSoftness: number
  /** -1 tightens the cut-out around people, 1 widens it. */
  blurShift: number
  /** How much bright points in the background spread into discs, 0 to 1. */
  blurBloom: number
  /** Evens out flickering edges in exports, 0 to 1. */
  blurSmoothing: number
  fadeIn: number
  fadeOut: number
  /** Length of the cross dissolve from the clip just before this one. */
  dissolve: number
}

export const DEFAULT_PROPS: Readonly<ClipProps> = {
  x: 0,
  y: 0,
  scale: 1,
  opacity: 1,
  volume: 1,
  brightness: 0,
  contrast: 1,
  saturation: 1,
  exposure: 0,
  temperature: 0,
  tint: 0,
  highlights: 0,
  shadows: 0,
  whites: 0,
  blacks: 0,
  liftHue: 0,
  liftAmount: 0,
  liftLevel: 0,
  gammaHue: 0,
  gammaAmount: 0,
  gammaLevel: 0,
  gainHue: 0,
  gainAmount: 0,
  gainLevel: 0,
  lutAmount: 1,
  grain: 0,
  grainSize: 1.5,
  grainRoughness: 0.5,
  grainColor: 0,
  blur: 0,
  blurSoftness: 0.3,
  blurShift: 0,
  blurBloom: 0.25,
  blurSmoothing: 0.5,
  fadeIn: 0,
  fadeOut: 0,
  dissolve: 0,
}

const LIMITS: Record<keyof ClipProps, [number, number]> = {
  x: [-10_000, 10_000],
  y: [-10_000, 10_000],
  scale: [0.01, 10],
  opacity: [0, 1],
  volume: [0, 2],
  brightness: [-1, 1],
  contrast: [0, 2],
  saturation: [0, 2],
  exposure: [-4, 4],
  temperature: [-1, 1],
  tint: [-1, 1],
  highlights: [-1, 1],
  shadows: [-1, 1],
  whites: [-1, 1],
  blacks: [-1, 1],
  liftHue: [0, 360],
  liftAmount: [0, 1],
  liftLevel: [-1, 1],
  gammaHue: [0, 360],
  gammaAmount: [0, 1],
  gammaLevel: [-1, 1],
  gainHue: [0, 360],
  gainAmount: [0, 1],
  gainLevel: [-1, 1],
  lutAmount: [0, 1],
  grain: [0, 1],
  grainSize: [0.5, 6],
  grainRoughness: [0, 1],
  grainColor: [0, 1],
  blur: [0, 1],
  blurSoftness: [0, 1],
  blurShift: [-1, 1],
  blurBloom: [0, 1],
  blurSmoothing: [0, 1],
  fadeIn: [0, Infinity],
  fadeOut: [0, Infinity],
  dissolve: [0, Infinity],
}

export interface Title {
  text: string
  /** Height of the letters as a fraction of the frame height. */
  size: number
  color: string
}

/** Titles have no file behind them. */
export const TITLE_MEDIA = 'title'

export interface Clip {
  id: string
  mediaId: string
  /** Position on the timeline. */
  start: number
  duration: number
  /** Where in the source file the clip begins. */
  offset: number
  /** Length of the source, or null for stills, which can be stretched freely. */
  sourceDuration: number | null
  /** Clips sharing a link are the picture and sound of one thing and are edited together. */
  linkId: string | null
  props: ClipProps
  title?: Title
  /** A lookup table from the sequence's list, applied to the picture. */
  lutId?: string
  curves?: Curves
  masks?: Mask[]
}

export interface Track {
  id: string
  kind: TrackKind
  name: string
  /** Sorted by start, never overlapping. */
  clips: Clip[]
}

export interface Sequence {
  width: number
  height: number
  fps: number
  /** In display order: video tracks from top to bottom, then audio tracks. */
  tracks: Track[]
  /** Lookup tables imported into this project. */
  luts?: Lut[]
}

export interface SourceMedia {
  id: string
  kind: MediaKind
  durationUs: number
  width: number | null
  height: number | null
  fps: number | null
  hasAudio: boolean
}

export const STILL_DURATION = 5 * MICROS_PER_SECOND

const track = (kind: TrackKind, number: number): Track => ({
  id: `${kind[0]}${number}`,
  kind,
  name: `${kind[0].toUpperCase()}${number}`,
  clips: [],
})

export const emptySequence = (): Sequence => ({
  width: 1920,
  height: 1080,
  fps: 30,
  tracks: [track('video', 2), track('video', 1), track('audio', 1), track('audio', 2)],
})

export function addTrack(sequence: Sequence, kind: TrackKind): Sequence {
  const added = track(kind, sequence.tracks.filter((t) => t.kind === kind).length + 1)
  // New video tracks go on top, new audio tracks at the bottom.
  return { ...sequence, tracks: kind === 'video' ? [added, ...sequence.tracks] : [...sequence.tracks, added] }
}

export const clipEnd = (clip: Clip): number => clip.start + clip.duration

export const allClips = (sequence: Sequence): Clip[] => sequence.tracks.flatMap((t) => t.clips)

export const sequenceEnd = (sequence: Sequence): number => Math.max(0, ...allClips(sequence).map(clipEnd))

/** Where a file added "at the end" goes: after whatever is on the main tracks it will occupy. */
export function appendTime(sequence: Sequence, kind: MediaKind): number {
  const names = kind === 'audio' ? ['A1'] : kind === 'image' ? ['V1'] : ['V1', 'A1']
  return Math.max(0, ...sequence.tracks.filter((t) => names.includes(t.name)).flatMap((t) => t.clips.map(clipEnd)))
}

export const frameDuration = (sequence: Sequence): number => MICROS_PER_SECOND / sequence.fps
export const frameTime = (sequence: Sequence, index: number): number => Math.round(index * frameDuration(sequence))
export const frameIndex = (sequence: Sequence, time: number): number => Math.floor((time + 500) / frameDuration(sequence))
export const snapToFrame = (sequence: Sequence, time: number): number =>
  frameTime(sequence, Math.round(time / frameDuration(sequence)))
export const frameCount = (sequence: Sequence): number => Math.ceil((sequenceEnd(sequence) - 500) / frameDuration(sequence))

/** The given clips plus everything linked to them. */
export function withLinked(sequence: Sequence, ids: Iterable<string>): Set<string> {
  const chosen = new Set(ids)
  const clips = allClips(sequence)
  const links = new Set(clips.filter((c) => chosen.has(c.id) && c.linkId).map((c) => c.linkId))
  for (const clip of clips) if (clip.linkId && links.has(clip.linkId)) chosen.add(clip.id)
  return chosen
}

const byStart = (a: Clip, b: Clip) => a.start - b.start

const mapTracks = (sequence: Sequence, change: (track: Track) => Clip[]): Sequence => ({
  ...sequence,
  tracks: sequence.tracks.map((t) => {
    const clips = change(t)
    return clips === t.clips ? t : { ...t, clips: [...clips].sort(byStart) }
  }),
})

/**
 * Cuts a clip at a time inside it. Picture and sound cut at the same moment get the same new
 * link, so the two right-hand halves stay together.
 */
function cut(clip: Clip, time: number): [Clip, Clip] {
  const head = time - clip.start
  // Each half keeps the fade at its own outer edge.
  return [
    { ...clip, duration: head, props: { ...clip.props, fadeOut: 0 } },
    {
      ...clip,
      props: { ...clip.props, fadeIn: 0, dissolve: 0 },
      id: crypto.randomUUID(),
      start: time,
      duration: clip.duration - head,
      offset: clip.sourceDuration === null ? 0 : clip.offset + head,
      linkId: clip.linkId && `${clip.linkId.split('@')[0]}@${time}`,
    },
  ]
}

/** Empties a time range on a list of clips, trimming or splitting whatever is in the way. */
function clearRange(clips: Clip[], from: number, to: number): Clip[] {
  return clips.flatMap((clip) => {
    if (clipEnd(clip) <= from || clip.start >= to) return [clip]
    const kept: Clip[] = []
    if (clip.start < from) kept.push(cut(clip, from)[0])
    if (clipEnd(clip) > to) kept.push(cut(clip, to)[1])
    return kept
  })
}

/** Puts clips on tracks, overwriting what was there. */
function place(sequence: Sequence, placements: { trackId: string; clip: Clip }[]): Sequence {
  return mapTracks(sequence, (t) => {
    const arriving = placements.filter((p) => p.trackId === t.id)
    if (arriving.length === 0) return t.clips
    return arriving.reduce((clips, { clip }) => [...clearRange(clips, clip.start, clipEnd(clip)), clip], t.clips)
  })
}

const even = (value: number) => value - (value % 2)

/**
 * Adds a file to the timeline at a time. Video goes on the video track, with its sound linked on
 * an audio track. The first picture added to an empty timeline decides its size and frame rate.
 */
export function addMedia(sequence: Sequence, media: SourceMedia, time: number, trackId?: string): { sequence: Sequence; ids: string[] } {
  let result = sequence
  const first = allClips(sequence).every((c) => c.title)
  if (first && media.width && media.height) {
    result = { ...result, width: even(media.width), height: even(media.height), fps: media.fps ?? result.fps }
  }
  const start = Math.max(0, snapToFrame(result, time))
  const sourceDuration = media.kind === 'image' ? null : media.durationUs
  const duration = sourceDuration ?? STILL_DURATION
  const target = result.tracks.find((t) => t.id === trackId)
  /** The track dropped on if it's the right kind, otherwise the matching main track. */
  const choose = (kind: TrackKind) => {
    if (target?.kind === kind) return target.id
    // Dropping on V2 puts the sound on A2, and so on.
    const number = target ? target.name.slice(1) : '1'
    const tracks = result.tracks.filter((t) => t.kind === kind)
    return (tracks.find((t) => t.name.slice(1) === number) ?? tracks.find((t) => t.name.endsWith('1'))!).id
  }
  const picture = media.kind !== 'audio'
  const sound = media.kind === 'audio' || (media.kind === 'video' && media.hasAudio)
  const linkId = picture && sound ? crypto.randomUUID() : null
  const make = (): Clip => ({
    id: crypto.randomUUID(),
    mediaId: media.id,
    start,
    duration,
    offset: 0,
    sourceDuration,
    linkId,
    props: { ...DEFAULT_PROPS },
  })
  const placements = [
    ...(picture ? [{ trackId: choose('video'), clip: make() }] : []),
    ...(sound ? [{ trackId: choose('audio'), clip: make() }] : []),
  ]
  return { sequence: place(result, placements), ids: placements.map((p) => p.clip.id) }
}

export const DEFAULT_TITLE: Readonly<Title> = { text: 'Title', size: 0.1, color: '#ffffff' }

/** Puts a title at a time, on the first video track above everything else showing then. */
export function addTitle(sequence: Sequence, time: number): { sequence: Sequence; id: string } {
  const start = Math.max(0, snapToFrame(sequence, time))
  const busy = (t: Track) => t.clips.some((c) => c.start < start + STILL_DURATION && clipEnd(c) > start)
  let result = sequence
  let videos = result.tracks.filter((t) => t.kind === 'video')
  const highest = videos.findIndex(busy)
  if (highest === 0) {
    result = addTrack(result, 'video')
    videos = result.tracks.filter((t) => t.kind === 'video')
  }
  const target = highest < 0 ? videos[videos.length - 1] : videos[Math.max(0, highest - 1)]
  const clip: Clip = {
    id: crypto.randomUUID(),
    mediaId: TITLE_MEDIA,
    start,
    duration: STILL_DURATION,
    offset: 0,
    sourceDuration: null,
    linkId: null,
    props: { ...DEFAULT_PROPS },
    title: { ...DEFAULT_TITLE },
  }
  return { sequence: place(result, [{ trackId: target.id, clip }]), id: clip.id }
}

/** Changes the words or style of a title clip. */
export function setTitle(sequence: Sequence, id: string, change: Partial<Title>): Sequence {
  const clip = allClips(sequence).find((c) => c.id === id)
  const title = clip?.title
  if (!title || (Object.keys(change) as (keyof Title)[]).every((key) => change[key] === title[key])) return sequence
  return mapTracks(sequence, (t) =>
    t.clips.includes(clip) ? t.clips.map((c) => (c === clip ? { ...c, title: { ...title, ...change } } : c)) : t.clips,
  )
}

/**
 * Moves clips in time, and optionally moves those of one kind up or down by a number of tracks.
 * Clips they land on are overwritten.
 */
export function moveClips(sequence: Sequence, ids: Iterable<string>, delta: number, kind: TrackKind = 'video', tracks = 0): Sequence {
  const chosen = withLinked(sequence, ids)
  const moving = sequence.tracks.flatMap((t) => t.clips.filter((c) => chosen.has(c.id)).map((clip) => ({ track: t, clip })))
  if (moving.length === 0) return sequence
  const shift = Math.max(delta, -Math.min(...moving.map((m) => m.clip.start)))

  // Only shift between tracks if every affected clip has somewhere to go.
  const sameKind = sequence.tracks.filter((t) => t.kind === kind)
  const fits = moving
    .filter((m) => m.track.kind === kind)
    .every((m) => sameKind[sameKind.indexOf(m.track) + tracks] !== undefined)
  const trackShift = fits ? tracks : 0
  if (shift === 0 && trackShift === 0) return sequence

  const lifted = mapTracks(sequence, (t) =>
    t.clips.some((c) => chosen.has(c.id)) ? t.clips.filter((c) => !chosen.has(c.id)) : t.clips,
  )
  return place(
    lifted,
    moving.map(({ track: from, clip }) => ({
      trackId: from.kind === kind ? sameKind[sameKind.indexOf(from) + trackShift].id : from.id,
      clip: { ...clip, start: clip.start + shift },
    })),
  )
}

export type Edge = 'start' | 'end'

/** Drags one edge of a clip (and its linked partners). Trimming stops at neighbours and at the ends of the source. */
export function trimClip(sequence: Sequence, id: string, edge: Edge, time: number): Sequence {
  const chosen = withLinked(sequence, [id])
  const dragged = allClips(sequence).find((c) => c.id === id)
  if (!dragged) return sequence
  let delta = time - (edge === 'start' ? dragged.start : clipEnd(dragged))
  const shortest = Math.round(frameDuration(sequence))

  // Narrow the movement to what every linked clip allows.
  let low = -Infinity
  let high = Infinity
  for (const t of sequence.tracks) {
    t.clips.forEach((clip, i) => {
      if (!chosen.has(clip.id)) return
      if (edge === 'start') {
        const previous = t.clips[i - 1]
        low = Math.max(low, (previous ? clipEnd(previous) : 0) - clip.start)
        if (clip.sourceDuration !== null) low = Math.max(low, -clip.offset)
        high = Math.min(high, clip.duration - shortest)
      } else {
        const next = t.clips[i + 1]
        low = Math.max(low, shortest - clip.duration)
        if (next) high = Math.min(high, next.start - clipEnd(clip))
        if (clip.sourceDuration !== null) high = Math.min(high, clip.sourceDuration - clip.offset - clip.duration)
      }
    })
  }
  delta = Math.min(high, Math.max(low, delta))
  if (delta === 0 || low > high) return sequence

  return mapTracks(sequence, (t) => {
    if (!t.clips.some((c) => chosen.has(c.id))) return t.clips
    return t.clips.map((clip) => {
      if (!chosen.has(clip.id)) return clip
      if (edge === 'end') return { ...clip, duration: clip.duration + delta }
      return {
        ...clip,
        start: clip.start + delta,
        duration: clip.duration - delta,
        offset: clip.sourceDuration === null ? 0 : clip.offset + delta,
      }
    })
  })
}

/** Cuts at a time: the given clips (and partners), or every clip under that time if none are given. */
export function splitAt(sequence: Sequence, time: number, ids?: Iterable<string>): Sequence {
  const at = snapToFrame(sequence, time)
  const chosen = ids ? withLinked(sequence, ids) : null
  const hit = (c: Clip) => c.start < at && at < clipEnd(c) && (!chosen || chosen.has(c.id))
  if (!allClips(sequence).some(hit)) return sequence
  return mapTracks(sequence, (t) => (t.clips.some(hit) ? t.clips.flatMap((c) => (hit(c) ? cut(c, at) : [c])) : t.clips))
}

export function deleteClips(sequence: Sequence, ids: Iterable<string>): Sequence {
  const chosen = withLinked(sequence, ids)
  if (!allClips(sequence).some((c) => chosen.has(c.id))) return sequence
  return mapTracks(sequence, (t) =>
    t.clips.some((c) => chosen.has(c.id)) ? t.clips.filter((c) => !chosen.has(c.id)) : t.clips,
  )
}

/**
 * Deletes clips and closes the gaps they leave. All tracks move together when they can; if
 * something else spans a gap (music under a cut, say) only the tracks deleted from move.
 */
export function rippleDelete(sequence: Sequence, ids: Iterable<string>): Sequence {
  const chosen = withLinked(sequence, ids)
  const removed = allClips(sequence).filter((c) => chosen.has(c.id)).sort(byStart)
  if (removed.length === 0) return sequence
  const affected = new Set(sequence.tracks.filter((t) => t.clips.some((c) => chosen.has(c.id))).map((t) => t.id))

  const ranges: [number, number][] = []
  for (const clip of removed) {
    const last = ranges.at(-1)
    if (last && clip.start <= last[1]) last[1] = Math.max(last[1], clipEnd(clip))
    else ranges.push([clip.start, clipEnd(clip)])
  }

  let result = deleteClips(sequence, chosen)
  // Later gaps first, so earlier positions stay valid.
  for (const [from, to] of ranges.reverse()) {
    const clear = (t: Track) => t.clips.every((c) => clipEnd(c) <= from || c.start >= to)
    const everyTrack = result.tracks.every(clear)
    result = mapTracks(result, (t) => {
      if (!(everyTrack || (affected.has(t.id) && clear(t))) || !t.clips.some((c) => c.start >= to)) return t.clips
      return t.clips.map((c) => (c.start >= to ? { ...c, start: c.start - (to - from) } : c))
    })
  }
  return result
}

/** Times worth snapping to: the start, the playhead and every clip edge not being moved. */
export function snapPoints(sequence: Sequence, playhead: number, moving: Set<string>): number[] {
  return [0, playhead, ...allClips(sequence).filter((c) => !moving.has(c.id)).flatMap((c) => [c.start, clipEnd(c)])]
}

/** Adjusts a movement so that one of the edges lands on a snap point, if any is within reach. */
export function snapDelta(edges: number[], delta: number, points: number[], reach: number): { delta: number; at: number | null } {
  let best = { delta, at: null as number | null, distance: reach }
  for (const edge of edges) {
    for (const point of points) {
      const distance = Math.abs(point - (edge + delta))
      if (distance <= best.distance) best = { delta: point - edge, at: point, distance }
    }
  }
  return { delta: best.delta, at: best.at }
}

/** Changes how the given clips look or sound. Linked partners are left alone. */
export function setProps(sequence: Sequence, ids: Iterable<string>, change: Partial<ClipProps>): Sequence {
  const chosen = new Set(ids)
  let changed = false
  const next = mapTracks(sequence, (t) => {
    if (!t.clips.some((c) => chosen.has(c.id))) return t.clips
    return t.clips.map((clip) => {
      if (!chosen.has(clip.id)) return clip
      const props = { ...clip.props }
      for (const key of Object.keys(change) as (keyof ClipProps)[]) {
        const [low, high] = LIMITS[key]
        const limit = key === 'fadeIn' || key === 'fadeOut' || key === 'dissolve' ? clip.duration : high
        const value = Math.min(limit, Math.max(low, change[key]!))
        if (!Number.isFinite(value) || value === props[key]) continue
        props[key] = value
        changed = true
      }
      return { ...clip, props }
    })
  })
  return changed ? next : sequence
}

/** The settings that make up a clip's look, as opposed to its place, sound and timing. */
export const GRADE_KEYS = [
  'exposure', 'temperature', 'tint', 'highlights', 'shadows', 'whites', 'blacks', 'brightness', 'contrast', 'saturation',
  'liftHue', 'liftAmount', 'liftLevel', 'gammaHue', 'gammaAmount', 'gammaLevel', 'gainHue', 'gainAmount', 'gainLevel',
  'lutAmount', 'blur', 'blurSoftness', 'blurShift', 'blurBloom', 'blurSmoothing', 'grain', 'grainSize', 'grainRoughness', 'grainColor',
] as const satisfies readonly (keyof ClipProps)[]

/** Changes video clips. The change returns the same clip if there's nothing to do. */
function changePictures(sequence: Sequence, ids: Iterable<string>, change: (clip: Clip) => Clip): Sequence {
  const chosen = new Set(ids)
  let changed = false
  const next = mapTracks(sequence, (t) => {
    if (t.kind !== 'video' || !t.clips.some((c) => chosen.has(c.id))) return t.clips
    return t.clips.map((c) => {
      const result = chosen.has(c.id) ? change(c) : c
      if (result !== c) changed = true
      return result
    })
  })
  return changed ? next : sequence
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Sets one curve of some clips. No points, or points that change nothing, removes it. */
export function setCurve(sequence: Sequence, ids: Iterable<string>, channel: CurveChannel, points: readonly Point[]): Sequence {
  const curve = cleanCurve(channel, points)
  return changePictures(sequence, ids, (clip) => {
    if (same(clip.curves?.[channel], curve)) return clip
    const curves: Curves = { ...clip.curves, [channel]: curve }
    if (!curve) delete curves[channel]
    return { ...clip, curves: Object.keys(curves).length ? curves : undefined }
  })
}

/** Replaces the masks of some clips. */
export function setMasks(sequence: Sequence, ids: Iterable<string>, masks: readonly Mask[]): Sequence {
  const next = masks.length ? masks.slice(0, MAX_MASKS) : undefined
  return changePictures(sequence, ids, (clip) => (same(clip.masks, next) ? clip : { ...clip, masks: next }))
}

/** Gives clips a lookup table, or takes it away. */
export function setLut(sequence: Sequence, ids: Iterable<string>, lutId: string | undefined): Sequence {
  const chosen = new Set(ids)
  let changed = false
  const next = mapTracks(sequence, (t) => {
    if (t.kind !== 'video' || !t.clips.some((c) => chosen.has(c.id) && c.lutId !== lutId)) return t.clips
    changed = true
    return t.clips.map((c) => (chosen.has(c.id) ? { ...c, lutId } : c))
  })
  return changed ? next : sequence
}

/** Adds an imported table to the project and puts it on clips. */
export function addLut(sequence: Sequence, lut: Lut, ids: Iterable<string> = []): Sequence {
  return setLut({ ...sequence, luts: [...(sequence.luts ?? []), lut] }, ids, lut.id)
}

/** Makes clips look like another one. */
export function copyGrade(sequence: Sequence, fromId: string, ids: Iterable<string>): Sequence {
  const from = allClips(sequence).find((c) => c.id === fromId)
  if (!from) return sequence
  const chosen = [...ids]
  const look = Object.fromEntries(GRADE_KEYS.map((key) => [key, from.props[key]]))
  const graded = setLut(setProps(sequence, chosen, look), chosen, from.lutId)
  return changePictures(graded, chosen, (c) =>
    same(c.curves, from.curves) && same(c.masks, from.masks) ? c : { ...c, curves: from.curves, masks: from.masks },
  )
}

/** Where a picture lands in a frame: fitted inside it, then scaled and moved. Offsets are scaled with the frame. */
export function placePicture(frame: { width: number; height: number; scale: number }, picture: { width: number; height: number }, props: ClipProps) {
  const fit = Math.min(frame.width / picture.width, frame.height / picture.height) * props.scale
  const w = picture.width * fit
  const h = picture.height * fit
  return { x: (frame.width - w) / 2 + props.x * frame.scale, y: (frame.height - h) / 2 + props.y * frame.scale, w, h }
}

const ratio = (value: number) => Math.min(1, Math.max(0, value))

/** The clip that ends where this one starts, which is what a cross dissolve comes from. */
export function clipBefore(sequence: Sequence, track: Track, clip: Clip): Clip | null {
  const previous = track.clips[track.clips.indexOf(clip) - 1]
  return previous && clip.start - clipEnd(previous) < frameDuration(sequence) ? previous : null
}

/** How far a clip's own fades have brought it up at a time. */
function fade({ props, start, duration }: Clip, time: number): number {
  const rise = props.fadeIn > 0 ? ratio((time - start) / props.fadeIn) : 1
  const fall = props.fadeOut > 0 ? ratio((start + duration - time) / props.fadeOut) : 1
  return rise * fall
}

export interface Layer {
  clip: Clip
  alpha: number
  /** 'add' sums with what is underneath, which makes a dissolve over black exact. */
  blend: 'over' | 'add'
}

/** The pictures that make up the frame at a time, from the bottom up. */
export function layersAt(sequence: Sequence, time: number): Layer[] {
  const layers: Layer[] = []
  const at = time + 500
  for (let i = sequence.tracks.length - 1; i >= 0; i--) {
    const t = sequence.tracks[i]
    if (t.kind !== 'video') continue
    const clip = t.clips.find((c) => c.start <= at && at < clipEnd(c))
    if (!clip) continue
    let alpha = clip.props.opacity * fade(clip, time)
    let blend: Layer['blend'] = 'over'
    const length = Math.min(clip.props.dissolve, clip.duration)
    if (length > 0 && time - clip.start < length) {
      const progress = ratio((time - clip.start) / length)
      const previous = clipBefore(sequence, t, clip)
      if (previous) {
        // The outgoing picture plays on past its end, underneath.
        const bottom = layers.length === 0
        layers.push({ clip: previous, alpha: previous.props.opacity * (bottom ? 1 - progress : 1), blend: 'over' })
        if (bottom) blend = 'add'
      }
      alpha *= progress
    }
    layers.push({ clip, alpha, blend })
  }
  return layers
}

export interface AudioSpan {
  clip: Clip
  /** Where the sound stops, which is past the clip's end if the next clip dissolves from it. */
  to: number
}

/** Every stretch of sound on the audio tracks. */
export function audioSpans(sequence: Sequence): AudioSpan[] {
  return sequence.tracks
    .filter((t) => t.kind === 'audio')
    .flatMap((t) =>
      t.clips.map((clip, i) => {
        const next = t.clips[i + 1]
        const tail = next && clipBefore(sequence, t, next) ? Math.min(next.props.dissolve, next.duration) : 0
        return { clip, to: clipEnd(clip) + tail }
      }),
    )
}

/** How loud a span is at a time, including its fades and dissolves. */
export function gainAt({ clip, to }: AudioSpan, time: number): number {
  const { props, start } = clip
  const end = clipEnd(clip)
  let gain = props.volume
  const length = Math.min(props.dissolve, clip.duration)
  if (length > 0) gain *= ratio((time - start) / length)
  if (time >= end) return gain * ratio((to - time) / (to - end))
  return gain * fade(clip, time)
}

export const withoutMedia = (sequence: Sequence, mediaId: string): Sequence =>
  mapTracks(sequence, (t) => (t.clips.some((c) => c.mediaId === mediaId) ? t.clips.filter((c) => c.mediaId !== mediaId) : t.clips))
