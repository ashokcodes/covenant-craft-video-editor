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
      fade_in: number('Seconds'),
      fade_out: number('Seconds'),
      dissolve: number('Seconds of cross dissolve from the clip just before, on the same track'),
    },
    ['clip_ids'],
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
