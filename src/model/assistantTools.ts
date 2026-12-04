/** The editing tools an AI model is offered. Names, descriptions and input shapes only. */

export interface ToolDefinition {
  name: string
  description: string
  inputSchema: { type: 'object'; properties: Record<string, object>; required?: string[]; additionalProperties: false }
}

const number = (description: string) => ({ type: 'number', description })
const text = (description: string) => ({ type: 'string', description })
const flag = (description: string) => ({ type: 'boolean', description })
const ids = { type: 'array', items: { type: 'string' }, minItems: 1, description: 'Clip ids from get_timeline' }

function tool(name: string, description: string, properties: Record<string, object> = {}, required: string[] = []): ToolDefinition {
  return { name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false } }
}

export const TOOLS: ToolDefinition[] = [
  tool(
    'get_timeline',
    'The current timeline (size, frame rate, tracks and clips with their ids and settings), the files in the media bin, the playhead and the selection. All times are seconds. Call this before editing.',
  ),
  tool(
    'add_clip',
    'Puts a file from the media bin on the timeline. Video brings its sound along on an audio track. Anything underneath is overwritten.',
    {
      media_id: text('Id of a media bin file'),
      at: number('Timeline time in seconds. Omit to add after what is already there.'),
      track: text('Track name such as V1, V2 or A2'),
    },
    ['media_id'],
  ),
  tool(
    'move_clip',
    'Moves a clip (with its linked picture or sound) to a new start time and optionally another track of the same kind. Overwrites what it lands on.',
    { clip_id: text('Clip id'), start: number('New start in seconds'), track: text('Track name') },
    ['clip_id'],
  ),
  tool(
    'trim_clip',
    'Moves the edges of a clip on the timeline, shortening or lengthening it within its source file and up to its neighbours.',
    { clip_id: text('Clip id'), start: number('New start of the clip in seconds'), end: number('New end of the clip in seconds') },
    ['clip_id'],
  ),
  tool(
    'split',
    'Cuts clips in two at a time. Without clip_ids, every clip under that time is cut.',
    { at: number('Timeline time in seconds'), clip_ids: ids },
    ['at'],
  ),
  tool(
    'delete_clips',
    'Removes clips (with linked partners). With ripple, later clips move up to close the gap.',
    { clip_ids: ids, ripple: flag('Close the gaps') },
    ['clip_ids'],
  ),
  tool(
    'cut_ranges',
    'Removes stretches of time from the whole timeline, on every track, and closes the gaps. Give all ranges in one call, in current timeline times.',
    {
      ranges: {
        type: 'array',
        minItems: 1,
        items: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
        description: 'Pairs of [from, to] in seconds',
      },
    },
    ['ranges'],
  ),
  tool(
    'set_properties',
    'Changes how clips look or sound. Only the settings given are changed. Picture settings belong on video clips, volume on audio clips; fades apply to either.',
    {
      clip_ids: ids,
      x: number('Horizontal offset from the centre, in timeline pixels'),
      y: number('Vertical offset from the centre, in timeline pixels, positive is down'),
      scale: number('1 fits inside the frame'),
      opacity: number('0 to 1'),
      volume: number('0 to 2, 1 is unchanged'),
      brightness: number('-1 to 1, 0 is unchanged'),
      contrast: number('0 to 2, 1 is unchanged'),
      saturation: number('0 to 2, 1 is unchanged, 0 is black and white'),
      exposure: number('-4 to 4 stops, 0 is unchanged'),
      temperature: number('-1 (cooler, bluer) to 1 (warmer, more orange). 0.1 is already visible.'),
      tint: number('-1 (greener) to 1 (more magenta)'),
      highlights: number('-1 to 1: lowers or lifts the bright tones'),
      shadows: number('-1 to 1: lowers or lifts the dark tones'),
      whites: number('-1 to 1: moves the white point'),
      blacks: number('-1 to 1: moves the black point, positive lifts black'),
      lift_hue: number('Lift (shadows) colour wheel: hue pushed towards, in degrees (0 red, 60 yellow, 120 green, 180 cyan, 240 blue, 300 magenta)'),
      lift_amount: number('Lift (shadows) colour wheel strength, 0 to 1. 0.05 to 0.2 is typical.'),
      lift_level: number('Lift (shadows) brightness, -1 to 1. 0.05 to 0.2 is typical.'),
      gamma_hue: number('Gamma (midtones) colour wheel: hue pushed towards, in degrees (0 red, 60 yellow, 120 green, 180 cyan, 240 blue, 300 magenta)'),
      gamma_amount: number('Gamma (midtones) colour wheel strength, 0 to 1. 0.05 to 0.2 is typical.'),
      gamma_level: number('Gamma (midtones) brightness, -1 to 1. 0.05 to 0.2 is typical.'),
      gain_hue: number('Gain (highlights) colour wheel: hue pushed towards, in degrees (0 red, 60 yellow, 120 green, 180 cyan, 240 blue, 300 magenta)'),
      gain_amount: number('Gain (highlights) colour wheel strength, 0 to 1. 0.05 to 0.2 is typical.'),
      gain_level: number('Gain (highlights) brightness, -1 to 1. 0.05 to 0.2 is typical.'),
      lut: text('Name or id of a lookup table listed in get_timeline, or "none" to remove it'),
      lut_amount: number('0 to 1, how much of the lookup table is mixed in'),
      blur: number('Background blur like a wide-aperture lens: 0 off, 1 strongest. 0.25 to 0.45 looks natural. Only people stay sharp, plus masks marked keep_sharp.'),
      blur_softness: number('0 to 1, how gradual the edge between sharp and blurred is'),
      blur_shift: number('-1 to 1: negative tightens the cut-out (less halo), positive widens it (keeps more of hair and hands)'),
      blur_bloom: number('0 to 1, how much bright background points spread into discs'),
      blur_smoothing: number('0 to 1, reduces edge flicker in the export'),
      grain: number('Film grain strength, 0 to 1. 0.15 to 0.35 is subtle, above 0.6 is heavy.'),
      grain_size: number('Grain width in timeline pixels, 0.5 to 6. 1.5 suits 1080p, 2.5 to 3 suits 4K or a 16mm look.'),
      grain_roughness: number('0 is soft and clumped, 1 is hard and fine'),
      grain_color: number('0 is grey grain, 1 is fully coloured'),
      fade_in: number('Seconds'),
      fade_out: number('Seconds'),
      dissolve: number('Seconds of cross dissolve from the clip just before, on the same track'),
    },
    ['clip_ids'],
  ),
  tool(
    'set_curve',
    'Sets one curve of video clips. For master, red, green and blue, points map input to output, both 0 to 1, such as [[0,0],[0.25,0.2],[0.75,0.82],[1,1]] for more contrast. For hueSat, x is hue divided by 360 and y sets saturation for that hue: 0.5 unchanged, 0 grey, 1 double; add points at 0.5 on both sides of a hue to leave other colours alone. An empty list removes the curve.',
    {
      clip_ids: ids,
      channel: { type: 'string', enum: ['master', 'red', 'green', 'blue', 'hueSat'] },
      points: { type: 'array', maxItems: 16, items: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 }, description: 'Pairs of [x, y]' },
    },
    ['clip_ids', 'channel', 'points'],
  ),
  tool(
    'set_mask',
    'Adds, changes or removes a mask: an area of the picture with its own adjustments, applied after the rest of the grade. A clip can have four. Masks do not follow moving subjects.',
    {
      clip_ids: ids,
      mask: number('Which mask, 1 to 4, as listed by get_timeline. Omit to add a new one.'),
      remove: flag('Remove that mask'),
      shape: { type: 'string', enum: ['ellipse', 'rectangle'] },
      x: number('Centre across the picture, 0 left to 1 right'),
      y: number('Centre down the picture, 0 top to 1 bottom'),
      width: number('Fraction of picture width'),
      height: number('Fraction of picture height'),
      rotation: number('Degrees clockwise'),
      feather: number('Edge softness, 0 to 1'),
      invert: flag('Adjust outside the shape instead'),
      keep_sharp: flag('Keep this area sharp under background blur, for things that are not people, such as a lectern or microphone stand'),
      exposure: number('-4 to 4 stops'),
      temperature: number('-1 to 1'),
      tint: number('-1 to 1'),
      contrast: number('0 to 2, 1 unchanged'),
      saturation: number('0 to 2, 1 unchanged'),
    },
    ['clip_ids'],
  ),
  tool(
    'analyze_frame',
    'Measures a finished frame like scopes do: brightness levels, clipping, colour casts in shadows, midtones and highlights, saturation, and likely skin tones. Percentages of full scale. Give a region to measure part of the picture, such as a face or a white wall.',
    {
      at: number('Timeline time in seconds'),
      region: { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4, description: '[left, top, width, height] as fractions of the frame' },
    },
    ['at'],
  ),
  tool(
    'copy_grade',
    'Gives clips the same colour settings, wheels, curves, masks, lookup table and film grain as another clip. Position, sound and fades are left alone.',
    { from_clip_id: text('Clip to copy from'), clip_ids: ids },
    ['from_clip_id', 'clip_ids'],
  ),
  tool(
    'add_title',
    'Adds centred text over the picture. Use y to move it down, for example for a lower third.',
    {
      text: text('The words. Use \\n for a new line.'),
      at: number('Start in seconds'),
      duration: number('Length in seconds, 5 if omitted'),
      size: number('Letter height as a fraction of the frame height, 0.1 if omitted'),
      color: text('Hex colour such as #ffffff'),
      x: number('Offset from the centre in pixels'),
      y: number('Offset from the centre in pixels, positive is down'),
    },
    ['text', 'at'],
  ),
  tool(
    'edit_title',
    'Changes the words or style of a title clip.',
    { clip_id: text('Title clip id'), text: text('New words'), size: number('Fraction of frame height'), color: text('Hex colour') },
    ['clip_id'],
  ),
  tool('add_track', 'Adds a video or audio track.', { kind: { type: 'string', enum: ['video', 'audio'] } }, ['kind']),
  tool('set_playhead', 'Moves the playhead, so the user sees that moment.', { at: number('Seconds') }, ['at']),
  tool(
    'view_frame',
    'Returns a picture of the finished timeline at a time, exactly as it will export. Use it to see footage and to check your work.',
    { at: number('Timeline time in seconds') },
    ['at'],
  ),
  tool(
    'view_media',
    'Returns a picture from a media bin file before it is on the timeline.',
    { media_id: text('Media id'), at: number('Time in the file in seconds') },
    ['media_id'],
  ),
  tool(
    'find_quiet',
    'Lists stretches of the timeline where the mixed sound is nearly silent, for removing pauses. You cannot hear the audio or read speech; this measures loudness only.',
    {
      threshold: number('Loudness below which it counts as quiet, 0 to 1. 0.03 if omitted.'),
      min_seconds: number('Shortest stretch to report, 0.7 if omitted'),
    },
  ),
]
