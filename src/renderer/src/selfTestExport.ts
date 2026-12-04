/** Self-test of export: five seconds of the numbered clip, starting part way in, as a timeline. */
import type { MediaInfo } from '../../model/protocol'
import { DEFAULT_PROPS, type Sequence, emptySequence, frameTime } from '../../model/sequence'
import type { MediaClient } from './mediaClient'

export async function testExport(client: MediaClient, file: Blob, info: MediaInfo, startIndex: number) {
  const sequence: Sequence = { ...emptySequence(), width: info.width, height: info.height, fps: 30000 / 1001 }
  const duration = frameTime(sequence, 150)
  for (const name of ['V1', 'A1']) {
    sequence.tracks.find((t) => t.name === name)!.clips = [
      {
        id: name,
        mediaId: 'numbered',
        start: 0,
        duration,
        offset: frameTime(sequence, startIndex),
        sourceDuration: info.durationUs,
        linkId: null,
        props: { ...DEFAULT_PROPS },
      },
    ]
  }
  await client.call('setSequence', { sequence, media: [{ id: 'numbered', kind: 'video', source: file }] })
  let buffer = new Uint8Array(1 << 20)
  let length = 0
  const result = await client.call('export', { width: info.width, height: info.height }, undefined, async (data, position) => {
    const end = position + data.byteLength
    if (end > buffer.length) {
      const larger = new Uint8Array(Math.max(end, buffer.length * 2))
      larger.set(buffer)
      buffer = larger
    }
    buffer.set(data, position)
    length = Math.max(length, end)
  })
  return { result, data: buffer.slice(0, length).buffer }
}
