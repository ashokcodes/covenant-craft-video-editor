import type { Ack, Request, Requests, Response } from '../model/protocol'
import { type Sequence, emptySequence } from '../model/sequence'
import { frame, open } from './clip'
import { exportSequence } from './export'
import { setReferences } from './mediaPool'
import { probe } from './probe'
import { sequenceFrames } from './sequenceVideo'
import { waveform } from './waveform'
import { nextAudio, nextFrame, startSequenceStream, startStream, stopAllStreams, stopStream } from './streams'

const scope = self as unknown as Worker
const send = (response: Response, transfer: Transferable[] = []) => scope.postMessage(response, transfer)

type Result = Requests[keyof Requests]['result']

const acks = new Map<number, (error?: string) => void>()
let nextChunk = 0

/** Hands a piece of an exported file to the page, and waits until it has been stored. */
function sendChunk(id: number, data: Uint8Array<ArrayBuffer>, position: number): Promise<void> {
  const chunk = nextChunk++
  return new Promise((resolve, reject) => {
    acks.set(chunk, (error) => (error ? reject(new Error(error)) : resolve()))
    send({ id, chunk, data, position }, [data.buffer])
  })
}

let sequence: Sequence = emptySequence()

async function handle(request: Request): Promise<[Result, Transferable[]?]> {
  switch (request.type) {
    case 'probe':
      return [await probe(request.params.source, request.params.name)]
    case 'open':
      // Streams read from the file being replaced.
      await stopAllStreams()
      return [await open(request.params.source)]
    case 'frame': {
      const result = await frame(request.params.index)
      return [result, [result.bitmap]]
    }
    case 'setSequence':
      sequence = request.params.sequence
      setReferences(request.params.media)
      return [null]
    case 'sequenceFrame': {
      for await (const result of sequenceFrames(sequence, request.params.index, request.params.index)) {
        return [result, [result.bitmap]]
      }
      throw new Error('There is no frame there')
    }
    case 'sequenceStream':
      return [startSequenceStream(sequence, request.params.fromUs, request.params.reverse)]
    case 'streamStart':
      return [startStream(request.params.fromUs, request.params.reverse)]
    case 'streamVideo': {
      const result = await nextFrame(request.params.stream)
      return [result, result ? [result.bitmap] : []]
    }
    case 'streamAudio': {
      const result = await nextAudio(request.params.stream)
      return [result, result?.channels.map((data) => data.buffer)]
    }
    case 'streamStop':
      return [await stopStream(request.params.stream)]
    case 'waveform': {
      const result = await waveform(request.params.source)
      return [result, [result.peaks.buffer]]
    }
    case 'export': {
      const { width, height } = request.params
      let reported = 0
      const write = (data: Uint8Array<ArrayBuffer>, position: number) => sendChunk(request.id, data, position)
      const progress = (fraction: number) => {
        // A few updates a second are plenty.
        if (fraction < 1 && performance.now() - reported < 200) return
        reported = performance.now()
        send({ id: request.id, progress: fraction })
      }
      return [await exportSequence(sequence, width, height, write, progress)]
    }
  }
}

scope.onmessage = async ({ data: request }: MessageEvent<Request | Ack>) => {
  if ('ack' in request) {
    acks.get(request.ack)?.(request.error)
    acks.delete(request.ack)
    return
  }
  const { id } = request
  try {
    const [result, transfer] = await handle(request)
    send({ id, ok: true, result }, transfer)
  } catch (error) {
    send({ id, ok: false, error: error instanceof Error ? error.message : String(error) })
  }
}
