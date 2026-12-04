import { bakeCurves, cleanCurve, curveValue, hueValue, wheelColor } from '../src/model/grade'
import { measure, scopes } from '../src/model/scopes'
import { lutValues, parseCube } from '../src/model/lut'
import { describe, expect, it } from 'vitest'
import { cutRanges, runEdit } from '../src/model/assistantEdits'
import { exportSize } from '../src/model/export'
import { commit, createHistory, redo, undo } from '../src/model/history'
import { parseProject, serializeProject } from '../src/model/project'
import { parseModels, providerError } from '../src/main/ai/opencode'
import { type Sequence, type SourceMedia, addMedia, addTitle, addTrack, appendTime, audioSpans, clipEnd, deleteClips, emptySequence, frameCount, gainAt, layersAt, moveClips, rippleDelete, sequenceEnd, setProps, setTitle, snapDelta, splitAt, trimClip, withLinked, addLut, allClips } from '../src/model/sequence'

const S = 1_000_000
const video: SourceMedia = { id: 'v', kind: 'video', durationUs: 10 * S, width: 1281, height: 720, fps: 25, hasAudio: true }
const music: SourceMedia = { id: 'm', kind: 'audio', durationUs: 60 * S, width: null, height: null, fps: null, hasAudio: true }
const still: SourceMedia = { id: 'p', kind: 'image', durationUs: 0, width: 800, height: 600, fps: null, hasAudio: false }

const track = (s: Sequence, name: string) => s.tracks.find((t) => t.name === name)!
const spans = (s: Sequence, name: string) => track(s, name).clips.map((c) => [c.start / S, clipEnd(c) / S])
const one = () => addMedia(emptySequence(), video, 0)

function expectNoOverlaps(s: Sequence) {
  for (const t of s.tracks) {
    t.clips.forEach((c, i) => {
      expect(c.duration).toBeGreaterThan(0)
      expect(c.start).toBeGreaterThanOrEqual(0)
      expect(Number.isInteger(c.start) && Number.isInteger(c.duration)).toBe(true)
      if (i) expect(c.start).toBeGreaterThanOrEqual(clipEnd(t.clips[i - 1]))
      if (c.sourceDuration !== null) expect(c.offset + c.duration).toBeLessThanOrEqual(c.sourceDuration)
    })
  }
}

describe('adding media', () => {
  it('links picture and sound, and adopts the first picture’s size and rate', () => {
    const { sequence, ids } = one()
    expect([sequence.width, sequence.height, sequence.fps]).toEqual([1280, 720, 25])
    expect(spans(sequence, 'V1')).toEqual([[0, 10]])
    expect(spans(sequence, 'A1')).toEqual([[0, 10]])
    expect(withLinked(sequence, [ids[0]]).size).toBe(2)
  })

  it('keeps the settings when more is added', () => {
    const s = addMedia(one().sequence, still, 20 * S).sequence
    expect(s.width).toBe(1280)
    expect(spans(s, 'V1')).toEqual([[0, 10], [20, 25]])
  })

  it('follows the track dropped on', () => {
    const s = addMedia(emptySequence(), video, 0, 'v2').sequence
    expect(spans(s, 'V2')).toEqual([[0, 10]])
    expect(spans(s, 'A2')).toEqual([[0, 10]])
    expect(spans(addMedia(emptySequence(), music, 0, 'v2').sequence, 'A2')).toEqual([[0, 60]])
  })

  it('overwrites what is underneath', () => {
    const s = addMedia(one().sequence, still, 2 * S).sequence
    expect(spans(s, 'V1')).toEqual([[0, 2], [2, 7], [7, 10]])
    expect(spans(s, 'A1')).toEqual([[0, 10]])
    expect(track(s, 'V1').clips[2].offset).toBe(7 * S)
    expectNoOverlaps(s)
  })
})

describe('appending', () => {
  it('ignores long clips on other tracks', () => {
    const s = addMedia(one().sequence, music, 0, 'a2').sequence
    expect(appendTime(s, 'video')).toBe(10 * S)
    expect(appendTime(s, 'image')).toBe(10 * S)
    expect(appendTime(emptySequence(), 'audio')).toBe(0)
  })
})

describe('editing', () => {
  it('moves linked clips together and never before zero', () => {
    const { sequence, ids } = one()
    const later = moveClips(sequence, [ids[0]], 3 * S)
    expect(spans(later, 'V1')).toEqual([[3, 13]])
    expect(spans(later, 'A1')).toEqual([[3, 13]])
    expect(spans(moveClips(later, [ids[1]], -99 * S), 'V1')).toEqual([[0, 10]])
  })

  it('moves only the dragged kind between tracks', () => {
    const { sequence, ids } = one()
    const up = moveClips(sequence, [ids[0]], 0, 'video', -1)
    expect(spans(up, 'V2')).toEqual([[0, 10]])
    expect(spans(up, 'A1')).toEqual([[0, 10]])
    // There is nothing above V2.
    expect(moveClips(up, [ids[0]], 0, 'video', -1)).toBe(up)
    expect(moveClips(addTrack(up, 'video'), [ids[0]], 0, 'video', -1).tracks[0].clips).toHaveLength(1)
  })

  it('splits picture and sound into two linked pairs', () => {
    const s = splitAt(one().sequence, 4 * S)
    expect(spans(s, 'V1')).toEqual([[0, 4], [4, 10]])
    expect(spans(s, 'A1')).toEqual([[0, 4], [4, 10]])
    const right = track(s, 'V1').clips[1]
    expect(right.offset).toBe(4 * S)
    expect([...withLinked(s, [right.id])].sort()).toEqual([right.id, track(s, 'A1').clips[1].id].sort())
    expect(splitAt(s, 4 * S)).toBe(s)
  })

  it('trims within the source and up to neighbours', () => {
    const { sequence, ids } = one()
    const shorter = trimClip(sequence, ids[0], 'start', 2 * S)
    expect(spans(shorter, 'A1')).toEqual([[2, 10]])
    expect(track(shorter, 'V1').clips[0].offset).toBe(2 * S)
    expect(spans(trimClip(shorter, ids[0], 'start', -5 * S), 'V1')).toEqual([[0, 10]])
    expect(trimClip(sequence, ids[0], 'end', 30 * S)).toBe(sequence)
    const cut = splitAt(sequence, 4 * S)
    expect(trimClip(cut, track(cut, 'V1').clips[0].id, 'end', 8 * S)).toBe(cut)
    expect(spans(trimClip(sequence, ids[0], 'end', -S), 'V1')[0][1]).toBeCloseTo(0.04)
  })

  it('stretches stills freely', () => {
    const { sequence, ids } = addMedia(emptySequence(), still, 0)
    expect(spans(trimClip(sequence, ids[0], 'end', 100 * S), 'V1')).toEqual([[0, 100]])
  })

  it('deletes leaving a gap, or ripples it closed', () => {
    const cut = splitAt(splitAt(one().sequence, 3 * S), 6 * S)
    const middle = track(cut, 'V1').clips[1].id
    expect(spans(deleteClips(cut, [middle]), 'A1')).toEqual([[0, 3], [6, 10]])
    const closed = rippleDelete(cut, [middle])
    expect(spans(closed, 'V1')).toEqual([[0, 3], [3, 7]])
    expect(spans(closed, 'A1')).toEqual([[0, 3], [3, 7]])
    expectNoOverlaps(closed)
  })

  it('leaves music in place when it spans a rippled gap', () => {
    const withMusic = addMedia(splitAt(one().sequence, 5 * S), music, 0, 'a2').sequence
    const closed = rippleDelete(withMusic, [track(withMusic, 'V1').clips[0].id])
    expect(spans(closed, 'V1')).toEqual([[0, 5]])
    expect(spans(closed, 'A1')).toEqual([[0, 5]])
    expect(spans(closed, 'A2')).toEqual([[0, 60]])
  })

  it('ripples later clips on other tracks along', () => {
    const base = addMedia(one().sequence, still, 20 * S, 'v2').sequence
    const closed = rippleDelete(base, [track(base, 'V1').clips[0].id])
    expect(spans(closed, 'V2')).toEqual([[10, 15]])
  })
})

describe('queries', () => {
  it('stacks video tracks from the bottom up', () => {
    const s = addMedia(one().sequence, still, 2 * S, 'v2').sequence
    const stack = (time: number) => layersAt(s, time).map((l) => l.clip.mediaId)
    expect(stack(S)).toEqual(['v'])
    expect(stack(3 * S)).toEqual(['v', 'p'])
    expect(stack(7 * S)).toEqual(['v'])
    expect(stack(10 * S)).toEqual([])
    expect(sequenceEnd(s)).toBe(10 * S)
    expect(frameCount(s)).toBe(250)
  })

  it('snaps either edge to a nearby point', () => {
    expect(snapDelta([0, 5 * S], 4_950_000, [10 * S], 100_000)).toEqual({ delta: 5 * S, at: 10 * S })
    expect(snapDelta([0], 4 * S, [10 * S], 100_000)).toEqual({ delta: 4 * S, at: null })
  })

  it('survives random edits without overlaps', () => {
    let s = addMedia(one().sequence, music, 0, 'a2').sequence
    let seed = 7
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    for (let i = 0; i < 400; i++) {
      const clips = s.tracks.flatMap((t) => t.clips)
      if (clips.length < 2) s = addMedia(s, random(2) ? video : still, random(30) * S).sequence
      const all = s.tracks.flatMap((t) => t.clips)
      const id = all[random(all.length)].id
      const time = random(40_000) * 1000
      const edit = random(6)
      if (edit === 0) s = moveClips(s, [id], time - 20 * S, random(2) ? 'video' : 'audio', random(3) - 1)
      else if (edit === 1) s = trimClip(s, id, random(2) ? 'start' : 'end', time)
      else if (edit === 2) s = splitAt(s, time)
      else if (edit === 3) s = deleteClips(s, [id])
      else if (edit === 4) s = rippleDelete(s, [id])
      else s = addMedia(s, video, time).sequence
      expectNoOverlaps(s)
    }
  })
})

describe('looks and sound', () => {
  const pair = () => {
    const s = splitAt(one().sequence, 5 * S)
    return { s, picture: track(s, 'V1').clips, sound: track(s, 'A1').clips }
  }

  it('clamps values and leaves the partner alone', () => {
    const { sequence, ids } = one()
    const s = setProps(sequence, [ids[0]], { opacity: 3, fadeIn: 99 * S })
    expect(track(s, 'V1').clips[0].props).toMatchObject({ opacity: 1, fadeIn: 10 * S })
    expect(track(s, 'A1').clips[0].props.fadeIn).toBe(0)
    expect(setProps(sequence, ids, { opacity: 1 })).toBe(sequence)
  })

  it('fades in and out, and a split keeps each fade at its own end', () => {
    const { sequence, ids } = one()
    const faded = setProps(sequence, ids, { fadeIn: 2 * S, fadeOut: 2 * S, opacity: 0.5 })
    const alpha = (s: Sequence, time: number) => layersAt(s, time)[0].alpha
    expect([alpha(faded, S), alpha(faded, 5 * S), alpha(faded, 9 * S)]).toEqual([0.25, 0.5, 0.25])
    const [left, right] = track(splitAt(faded, 5 * S), 'V1').clips
    expect([left.props.fadeIn, left.props.fadeOut, right.props.fadeIn, right.props.fadeOut]).toEqual([2 * S, 0, 0, 2 * S])
  })

  it('dissolves from the clip before', () => {
    const { s, picture, sound } = pair()
    const d = setProps(s, [picture[1].id, sound[1].id], { dissolve: 2 * S })
    const half = layersAt(d, 6 * S)
    expect(half.map((l) => [l.clip.id, l.alpha, l.blend])).toEqual([
      [picture[0].id, 0.5, 'over'],
      [picture[1].id, 0.5, 'add'],
    ])
    expect(layersAt(d, 7 * S)).toHaveLength(1)
    const [out, incoming] = audioSpans(d)
    expect(out.to).toBe(7 * S)
    expect(gainAt(out, 6 * S) + gainAt(incoming, 6 * S)).toBeCloseTo(1)
  })

  it('treats a dissolve with nothing before it as a fade in', () => {
    const { sequence, ids } = one()
    const s = setProps(sequence, ids, { dissolve: 2 * S })
    expect(layersAt(s, S).map((l) => l.alpha)).toEqual([0.5])
    expect(gainAt(audioSpans(s)[0], S)).toBe(0.5)
  })
})

describe('titles', () => {
  it('go above whatever is showing, adding a track if needed', () => {
    const first = addTitle(one().sequence, S)
    expect(spans(first.sequence, 'V2')).toEqual([[1, 6]])
    const second = addTitle(first.sequence, 2 * S)
    expect(spans(second.sequence, 'V3')).toEqual([[2, 7]])
    expect(spans(addTitle(emptySequence(), 0).sequence, 'V1')).toEqual([[0, 5]])
  })

  it('don’t decide the timeline settings, and can be reworded', () => {
    const { sequence, id } = addTitle(emptySequence(), 0)
    expect(addMedia(sequence, video, 10 * S).sequence.fps).toBe(25)
    const renamed = setTitle(sequence, id, { text: 'Hello' })
    expect(track(renamed, 'V1').clips[0].title?.text).toBe('Hello')
    expect(setTitle(renamed, id, { text: 'Hello' })).toBe(renamed)
  })
})

describe('project files', () => {
  it('survive saving and loading, and reject anything else', () => {
    const s = addTitle(one().sequence, S).sequence
    expect(parseProject(serializeProject(s, [{ id: 'v', name: 'v.mp4', path: 'C:/v.mp4' }])).sequence).toEqual(s)
    for (const bad of ['', '{}', '{"version":1}', 'null', '{"version":2}']) expect(() => parseProject(bad)).toThrow()
  })

  it('names export sizes by the shorter side, with even dimensions', () => {
    expect(exportSize({ width: 1920, height: 1080 }, '720p')).toEqual({ width: 1280, height: 720 })
    expect(exportSize({ width: 1080, height: 1920 }, '4k')).toEqual({ width: 2160, height: 3840 })
    expect(exportSize({ width: 1280, height: 534 }, '1080p')).toEqual({ width: 2588, height: 1080 })
  })
})

describe('assistant tools', () => {
  const state = (sequence: Sequence) => ({ sequence, media: [{ ...video, name: 'v.mp4' }], playheadUs: 0, selection: [] })

  it('cut ranges out of every track and close up', () => {
    const base = addMedia(one().sequence, music, 0, 'a2').sequence
    const cut = cutRanges(base, [[6 * S, 7 * S], [2 * S, 4 * S]])
    expect(spans(cut, 'V1')).toEqual([[0, 2], [2, 4], [4, 7]])
    expect(spans(cut, 'A2')).toEqual([[0, 2], [2, 4], [4, 57]])
    expect(track(cut, 'V1').clips.map((c) => c.offset / S)).toEqual([0, 4, 7])
    expectNoOverlaps(cut)
  })

  it('edit in seconds', () => {
    const titled = runEdit(state(one().sequence), 'add_title', { text: 'Hi', at: 1, duration: 2, y: 200, color: '#FF0000' }).sequence!
    const [title] = track(titled, 'V2').clips
    expect([title.start, title.duration, title.props.y, title.title?.color]).toEqual([S, 2 * S, 200, '#ff0000'])
    const faded = runEdit(state(titled), 'set_properties', { clip_ids: [title.id], fade_in: 0.5 }).sequence!
    expect(track(faded, 'V2').clips[0].props.fadeIn).toBe(S / 2)
    expect(runEdit(state(faded), 'get_timeline', {}).reply).toContain('"fade_in":0.5')
  })

  it('explain bad input instead of acting on it', () => {
    const s = state(one().sequence)
    const bad: [string, Record<string, unknown>][] = [
      ['delete_clips', { clip_ids: ['nope'] }],
      ['split', { at: 'soon' }],
      ['add_clip', { media_id: 'x' }],
      ['cut_ranges', { ranges: [[3, 1]] }],
      ['set_properties', { clip_ids: [] }],
      ['format_disk', {}],
    ]
    for (const [name, args] of bad) expect(() => runEdit(s, name, args)).toThrow()
  })

  it('find provider errors in the OpenCode log', () => {
    const line = 'timestamp=x level=ERROR message="stream error" small=false error.error="AI_APICallError: Free usage limit reached."'
    expect(providerError(line)).toBe('Free usage limit reached.')
    expect(providerError(line.replace('small=false', 'small=true'))).toBeNull()
  })

  it('read the OpenCode model list', () => {
    const listing = 'a/one\n{\n "name": "One",\n "cost": {"input":0,"output":0},\n "capabilities": {"toolcall": true},\n "variants": {"low": {}, "high": {}}\n}\nb/two\n{\n "capabilities": {"toolcall": false}\n}\n'
    expect(parseModels(listing)).toEqual([{ id: 'a/one', label: 'One (a, free)', efforts: ['low', 'high'] }])
  })
})

describe('history', () => {
  it('undoes and redoes, and drops the redo list on a new edit', () => {
    let h = commit(commit(createHistory(1), 2), 3)
    expect(commit(h, 3)).toBe(h)
    h = undo(undo(h))
    expect(h.present).toBe(1)
    expect(undo(h)).toBe(h)
    expect(redo(h).present).toBe(2)
    expect(commit(h, 9).future).toEqual([])
  })
})

describe('grading', () => {
  const identity = () => {
    const rows = [0, 1].flatMap((b) => [0, 1].flatMap((g) => [0, 1].map((r) => `${r} ${g} ${b}`)))
    return parseCube(`TITLE "x"\n# comment\nLUT_3D_SIZE 2\n${rows.join('\n')}\n`, 'Plain')
  }
  const timeline = () =>
    addMedia(emptySequence(), { id: 'v', kind: 'video', durationUs: 10e6, width: 1920, height: 1080, fps: 25, hasAudio: false }, 0).sequence
  const state = (sequence: Sequence) => ({ sequence, media: [], playheadUs: 0, selection: [] })

  it('reads .cube files and refuses broken ones', () => {
    const lut = identity()
    expect([...lutValues(lut)].slice(0, 6)).toEqual([0, 0, 0, 1, 0, 0])
    expect(() => parseCube('LUT_3D_SIZE 2\n0 0 0', 'short')).toThrow()
    expect(() => parseCube('LUT_1D_SIZE 2\n0 0 0\n1 1 1', 'flat')).toThrow()
    expect(() => parseCube('LUT_3D_SIZE 200', 'huge')).toThrow()
  })

  it('keeps tables and grading in the project file, and fills in older ones', () => {
    const base = timeline()
    const [clip] = allClips(base)
    const graded = setProps(addLut(base, identity(), [clip.id]), [clip.id], { grain: 0.3, exposure: 99 })
    const loaded = parseProject(serializeProject(graded, [])).sequence
    expect(allClips(loaded)[0].props).toMatchObject({ grain: 0.3, exposure: 4 })
    expect(allClips(loaded)[0].lutId).toBe(loaded.luts![0].id)
    const old = JSON.parse(serializeProject(base, []))
    delete old.sequence.tracks[1].clips[0].props.grain
    expect(allClips(parseProject(JSON.stringify(old)).sequence)[0].props.grain).toBe(0)
    const damaged = JSON.parse(serializeProject(graded, []))
    damaged.sequence.luts[0].data = 'AAAA'
    expect(() => parseProject(JSON.stringify(damaged))).toThrow()
  })

  it('lets the assistant grade, use tables and copy a look', () => {
    const base = addLut(timeline(), identity())
    const two = splitAt(base, 5e6)
    const [a, b] = allClips(two)
    const graded = runEdit(state(two), 'set_properties', { clip_ids: [a.id], lut: 'plain', grain_size: 2, shadows: 0.2 }).sequence!
    const seen = runEdit(state(graded), 'get_timeline', {}).reply
    expect(seen).toContain('"grain_size":2')
    expect(seen).toContain('"lut":"Plain"')
    const copied = runEdit(state(graded), 'copy_grade', { from_clip_id: a.id, clip_ids: [b.id] }).sequence!
    expect(allClips(copied)[1]).toMatchObject({ lutId: base.luts![0].id, props: { grainSize: 2, shadows: 0.2 } })
    const cleared = runEdit(state(copied), 'set_properties', { clip_ids: [a.id], lut: 'none' }).sequence!
    expect(allClips(cleared)[0].lutId).toBeUndefined()
    expect(() => runEdit(state(two), 'set_properties', { clip_ids: [a.id], lut: 'missing' })).toThrow()
  })
})

describe('curves, wheels, masks and measurements', () => {
  const timeline = () =>
    addMedia(emptySequence(), { id: 'v', kind: 'video', durationUs: 10e6, width: 1920, height: 1080, fps: 25, hasAudio: true }, 0).sequence
  const state = (sequence: Sequence) => ({ sequence, media: [], playheadUs: 0, selection: [] })

  it('draws smooth curves that stay between their points', () => {
    const points: [number, number][] = [[0, 0], [0.25, 0.1], [0.75, 0.9], [1, 1]]
    const values = Array.from({ length: 101 }, (_, i) => curveValue(points, i / 100))
    expect(values.every((v, i) => i === 0 || v >= values[i - 1])).toBe(true)
    expect(curveValue(points, 0.25)).toBeCloseTo(0.1)
    expect(cleanCurve('master', [[1, 1], [0, 0]])).toBeUndefined()
    expect(cleanCurve('master', [[2, -1], [0, 0]])).toEqual([[0, 0], [1, 0]])
    expect(hueValue([[0.9, 1], [0.1, 0]].sort((a, b) => a[0] - b[0]) as [number, number][], 0)).toBeCloseTo(0.5)
    expect([...bakeCurves({}).slice(-4)]).toEqual([1, 1, 1, 1])
  })

  it('gives wheel colours no brightness of their own', () => {
    for (const hue of [0, 45, 200, 359]) {
      const [r, g, b] = wheelColor(hue, 1)
      expect(0.2126 * r + 0.7152 * g + 0.0722 * b).toBeCloseTo(0)
    }
    expect(wheelColor(0, 1)[0]).toBeGreaterThan(0.7)
  })

  it('lets the assistant set curves and masks, which are saved and copied', () => {
    const two = splitAt(timeline(), 5e6)
    const video = two.tracks.filter((t) => t.kind === 'video').flatMap((t) => t.clips)
    const sound = two.tracks.filter((t) => t.kind === 'audio').flatMap((t) => t.clips)
    const ids = [video[0].id, sound[0].id]
    let next = runEdit(state(two), 'set_curve', { clip_ids: ids, channel: 'red', points: [[0, 0.1], [1, 1]] }).sequence!
    next = runEdit(state(next), 'set_mask', { clip_ids: ids, x: 0.3, exposure: 0.5 }).sequence!
    next = runEdit(state(next), 'set_mask', { clip_ids: ids, mask: 1, feather: 9 }).sequence!
    next = runEdit(state(next), 'set_properties', { clip_ids: [video[0].id], gain_hue: 40, gain_amount: 0.2 }).sequence!
    next = runEdit(state(next), 'copy_grade', { from_clip_id: video[0].id, clip_ids: [video[1].id] }).sequence!
    const loaded = parseProject(serializeProject(next, [])).sequence
    for (const clip of loaded.tracks.filter((t) => t.kind === 'video').flatMap((t) => t.clips)) {
      expect(clip.curves).toEqual({ red: [[0, 0.1], [1, 1]] })
      expect(clip.masks).toMatchObject([{ x: 0.3, exposure: 0.5, feather: 1 }])
      expect(clip.props.gainAmount).toBe(0.2)
    }
    expect(loaded.tracks.filter((t) => t.kind === 'audio').flatMap((t) => t.clips).every((c) => !c.masks)).toBe(true)
    expect(runEdit(state(next), 'get_timeline', {}).reply).toContain('"mask":1')
    const removed = runEdit(state(next), 'set_mask', { clip_ids: [video[0].id], mask: 1, remove: true }).sequence!
    expect(removed.tracks.flatMap((t) => t.clips).find((c) => c.id === video[0].id)!.masks).toBeUndefined()
    expect(() => runEdit(state(next), 'set_mask', { clip_ids: ids, mask: 3 })).toThrow()
    expect(() => runEdit(state(next), 'set_curve', { clip_ids: ids, channel: 'red', points: [['a', 1]] })).toThrow()
  })

  it('measures levels, clipping, casts and part of a frame', () => {
    // Left half black, right half a warm light colour.
    const pixels = new Uint8ClampedArray(4 * 4 * 4)
    for (let i = 0; i < 16; i++) pixels.set(i % 4 < 2 ? [0, 0, 0, 255] : [255, 204, 153, 255], i * 4)
    const all = measure(pixels, 4, 4)
    expect(all.clipped_percent).toEqual({ black: 50, white: 50 })
    expect(all.brightness.black_point).toBe(0)
    expect(all.cast.highlights!.r).toBeGreaterThan(0)
    expect(all.cast.highlights!.b).toBeLessThan(0)
    expect(measure(pixels, 4, 4, [0.5, 0, 0.5, 1]).clipped_percent.black).toBe(0)
    const drawn = scopes(pixels, 4, 4, 4)
    expect(drawn.histogram[0][0]).toBe(8)
    expect(drawn.waveform[0][255 * 4 + 3]).toBe(4)
    expect(drawn.vectors.reduce((a, b) => a + b)).toBe(16)
  })
})

describe('background blur', () => {
  it('can be set by the assistant, with areas kept sharp, and is saved', () => {
    const base = addMedia(emptySequence(), { id: 'v', kind: 'video', durationUs: 10e6, width: 1920, height: 1080, fps: 25, hasAudio: false }, 0).sequence
    const [clip] = allClips(base)
    const state = (sequence: Sequence) => ({ sequence, media: [], playheadUs: 0, selection: [] })
    let next = runEdit(state(base), 'set_properties', { clip_ids: [clip.id], blur: 0.4, blur_shift: -5 }).sequence!
    next = runEdit(state(next), 'set_mask', { clip_ids: [clip.id], shape: 'rectangle', y: 0.9, keep_sharp: true }).sequence!
    next = runEdit(state(next), 'set_mask', { clip_ids: [clip.id], mask: 1, feather: 0.1 }).sequence!
    const [loaded] = allClips(parseProject(serializeProject(next, [])).sequence)
    expect(loaded.props).toMatchObject({ blur: 0.4, blurShift: -1 })
    expect(loaded.masks).toMatchObject([{ sharp: true, feather: 0.1 }])
    expect(runEdit(state(next), 'get_timeline', {}).reply).toContain('"blur_shift":-1')
  })
})
