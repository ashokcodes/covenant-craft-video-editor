/** The project file: the timeline, and where the files it uses live on disk. */
import { CURVE_CHANNELS, type Curves, MAX_MASKS, type Mask, cleanCurve, makeMask } from './grade'
import { type Lut, MAX_LUT_SIZE, lutDataLength } from './lut'
import { type Clip, DEFAULT_PROPS, type Sequence, type Track } from './sequence'

export interface ProjectMedia {
  id: string
  name: string
  path: string
}

export interface Project {
  version: 1
  sequence: Sequence
  media: ProjectMedia[]
}

export const PROJECT_EXTENSION = 'veproj'

/** A project as read from disk, with a way to load each file that still exists. */
export interface OpenedProject {
  path: string
  content: string
  /** URLs by media path. Missing files have none. */
  files: Record<string, string>
}

export const serializeProject = (sequence: Sequence, media: ProjectMedia[]): string =>
  JSON.stringify({ version: 1, sequence, media } satisfies Project, null, 1)

function expect(condition: unknown): asserts condition {
  if (!condition) throw new Error("This isn't a project file, or it is damaged")
}

const isText = (value: unknown): value is string => typeof value === 'string'
const isCount = (value: unknown) => Number.isFinite(value) && (value as number) >= 0

function checkClip(clip: Clip): Clip {
  expect(clip && isText(clip.id) && isText(clip.mediaId))
  expect(isCount(clip.start) && isCount(clip.offset) && Number.isFinite(clip.duration) && clip.duration > 0)
  // Properties added by later versions get their defaults.
  const props = { ...DEFAULT_PROPS }
  for (const key of Object.keys(props) as (keyof typeof props)[]) {
    if (Number.isFinite(clip.props?.[key])) props[key] = clip.props[key]
  }
  if (clip.title) expect(isText(clip.title.text) && isText(clip.title.color) && isCount(clip.title.size))
  expect(clip.lutId === undefined || isText(clip.lutId))
  let curves: Curves | undefined
  if (clip.curves !== undefined) {
    expect(clip.curves && typeof clip.curves === 'object')
    for (const channel of CURVE_CHANNELS) {
      const points = clip.curves[channel]
      if (points === undefined) continue
      expect(Array.isArray(points))
      const clean = cleanCurve(channel, points)
      if (clean) curves = { ...curves, [channel]: clean }
    }
  }
  let masks: Mask[] | undefined
  if (clip.masks !== undefined) {
    expect(Array.isArray(clip.masks) && clip.masks.length <= MAX_MASKS && clip.masks.every((m) => m && typeof m === 'object'))
    masks = clip.masks.map((m) => makeMask(m))
  }
  return { ...clip, ...(curves && { curves }), ...(masks && { masks }), props, linkId: clip.linkId ?? null, sourceDuration: clip.sourceDuration ?? null }
}

function checkLut(lut: Lut): Lut {
  expect(lut && isText(lut.id) && isText(lut.name) && isText(lut.data))
  expect(Number.isInteger(lut.size) && lut.size >= 2 && lut.size <= MAX_LUT_SIZE && lut.data.length === lutDataLength(lut.size))
  expect(/^[A-Za-z0-9+/]*={0,2}$/.test(lut.data))
  const range = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)
  expect(range(lut.domainMin) && range(lut.domainMax) && lut.domainMin.every((low, i) => lut.domainMax[i] > low))
  return lut
}

export function parseProject(text: string): Project {
  let data: Project | null = null
  try {
    data = JSON.parse(text) as Project
  } catch {
    // Reported below.
  }
  expect(data && typeof data === 'object')
  if (data.version !== 1) throw new Error('This project was saved by a different version of the editor')
  const { sequence, media } = data
  expect(sequence && isCount(sequence.width) && isCount(sequence.height) && sequence.fps > 0)
  expect(sequence.width > 0 && sequence.height > 0 && Array.isArray(sequence.tracks) && Array.isArray(media))
  expect(media.every((m) => m && isText(m.id) && isText(m.name) && isText(m.path)))
  const tracks = sequence.tracks.map((track: Track) => {
    expect(track && isText(track.id) && isText(track.name) && (track.kind === 'video' || track.kind === 'audio'))
    expect(Array.isArray(track.clips))
    return { ...track, clips: track.clips.map(checkClip).sort((a, b) => a.start - b.start) }
  })
  expect(tracks.some((t) => t.kind === 'video') && tracks.some((t) => t.kind === 'audio'))
  expect(sequence.luts === undefined || Array.isArray(sequence.luts))
  const luts = sequence.luts?.map(checkLut)
  return { version: 1, sequence: { ...sequence, tracks, ...(luts && { luts }) }, media }
}
