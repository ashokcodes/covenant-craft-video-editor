import type { Request, Requests, Response } from '../../model/protocol'

/** Stores a piece of a file being written. The worker waits for it before producing much more. */
export type Writer = (data: Uint8Array<ArrayBuffer>, position: number) => Promise<void>

interface Pending {
  resolve: (result: never) => void
  reject: (error: Error) => void
  onProgress?: (progress: number) => void
  write?: Writer
}

/** Promise-based access to the media worker. */
export class MediaClient {
  private worker = new Worker(new URL('../../workers/media.worker.ts', import.meta.url), { type: 'module' })
  private pending = new Map<number, Pending>()
  private nextId = 0

  constructor() {
    this.worker.onmessage = ({ data }: MessageEvent<Response>) => {
      const request = this.pending.get(data.id)
      if (!request) return
      if ('progress' in data) return request.onProgress?.(data.progress)
      if ('chunk' in data) {
        const reply = (error?: string) => this.worker.postMessage({ ack: data.chunk, error })
        return void request.write!(data.data, data.position).then(
          () => reply(),
          (error: Error) => reply(error.message),
        )
      }
      this.pending.delete(data.id)
      if (data.ok) request.resolve(data.result as never)
      else request.reject(new Error(data.error))
    }
    this.worker.onerror = (event) => this.fail(event.message || 'The media worker failed')
  }

  call<K extends keyof Requests>(
    type: K,
    params: Requests[K]['params'],
    onProgress?: (progress: number) => void,
    write?: Writer,
  ): Promise<Requests[K]['result']> {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onProgress, write })
      this.worker.postMessage({ id, type, params } as Request)
    })
  }

  /** Stops the worker at once. Anything still waiting fails. */
  dispose(): void {
    this.worker.terminate()
    this.fail('Cancelled')
  }

  private fail(message: string): void {
    for (const request of this.pending.values()) request.reject(new Error(message))
    this.pending.clear()
  }
}
