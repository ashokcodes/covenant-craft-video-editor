/** Cuts people out from their background, remembering recent results. */
import source from './segmentWorker.js?raw'

/** How much of each pixel belongs to a person, 0 to 255. */
export interface Matte {
  data: Uint8Array<ArrayBuffer>
  width: number
  height: number
}

/** Pictures are shrunk to this width first; the model works smaller still. */
const WIDTH = 512
const CACHE_SIZE = 200

let worker: Worker | null = null
let nextId = 0
const waiting = new Map<number, { resolve: (matte: Matte) => void; reject: (error: Error) => void }>()
const cache = new Map<string, Matte>()
const pending = new Map<string, Promise<Matte>>()

function start(): Worker {
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
  const created = new Worker(url)
  const fail = (message: string) => {
    for (const request of waiting.values()) request.reject(new Error(message))
    waiting.clear()
    created.terminate()
    if (worker === created) worker = null
  }
  created.onmessage = ({ data }) => {
    const request = waiting.get(data.id)
    waiting.delete(data.id)
    if (data.error) request?.reject(new Error(`Background blur failed: ${data.error}`))
    else request?.resolve(data.matte)
  }
  created.onerror = (event) => fail(`Background blur couldn't start: ${event.message}`)
  return created
}

async function find(image: CanvasImageSource & ImageBitmapSource, width: number, height: number): Promise<Matte> {
  const shrunk = await createImageBitmap(image, { resizeWidth: WIDTH, resizeHeight: Math.max(1, Math.round((WIDTH * height) / width)) })
  const id = nextId++
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject })
    ;(worker ??= start()).postMessage({ id, image: shrunk }, [shrunk])
  })
}

/** The cut-out for a picture, identified by a key that is the same whenever the picture is. */
export function matteFor(key: string, image: CanvasImageSource & ImageBitmapSource, width: number, height: number): Promise<Matte> {
  const known = cache.get(key)
  if (known) return Promise.resolve(known)
  let running = pending.get(key)
  if (!running) {
    running = find(image, width, height).then((matte) => {
      cache.set(key, matte)
      if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!)
      return matte
    })
    pending.set(key, running)
    void running.catch(() => {}).finally(() => pending.delete(key))
  }
  return running
}

/** Evens out flicker by leaning on the frame before wherever little has changed. */
export function steady(matte: Matte, previous: Matte | undefined, amount: number): Matte {
  if (!previous || amount <= 0 || previous.data.length !== matte.data.length) return matte
  const keep = 0.7 * Math.min(1, amount)
  const data = matte.data.slice()
  for (let i = 0; i < data.length; i++) {
    const change = previous.data[i] - data[i]
    // Large changes are movement, which must not leave a trail.
    if (change > -90 && change < 90) data[i] = Math.round(data[i] + change * keep)
  }
  return { ...matte, data }
}

/** Only one request in flight while playing, so that playback never waits. */
let busy = false
export function matteSoon(key: string, image: CanvasImageSource & ImageBitmapSource, width: number, height: number, ready: (matte: Matte) => void): void {
  const known = cache.get(key)
  if (known) return ready(known)
  if (busy) return
  busy = true
  // The picture may be closed before the answer comes, so it is copied at once.
  void createImageBitmap(image)
    .then(async (copy) => {
      try {
        ready(await matteFor(key, copy, width, height))
      } finally {
        copy.close()
      }
    })
    .catch((error) => console.warn(error))
    .finally(() => (busy = false))
}
