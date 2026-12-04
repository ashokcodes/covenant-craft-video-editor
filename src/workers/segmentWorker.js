// Finds people in pictures. This runs as a classic worker made from this text, because the
// MediaPipe runtime can't load itself inside a module worker.
const ASSETS = 'media://asset/'
self.exports = {}
importScripts(ASSETS + 'vision_bundle.cjs')
const { ImageSegmenter } = self.exports

let segmenter = null
async function load() {
  const model = await fetch(ASSETS + 'selfie_multiclass_256x256.tflite')
  if (!model.ok) throw new Error("The background blur model couldn't be read")
  return ImageSegmenter.createFromOptions(
    { wasmLoaderPath: ASSETS + 'vision_wasm_internal.js', wasmBinaryPath: ASSETS + 'vision_wasm_internal.wasm' },
    {
      baseOptions: { modelAssetBuffer: new Uint8Array(await model.arrayBuffer()), delegate: 'GPU' },
      canvas: new OffscreenCanvas(1, 1),
      runningMode: 'IMAGE',
      outputConfidenceMasks: true,
    },
  )
}

let queue = Promise.resolve()
self.onmessage = ({ data: { id, image } }) => {
  queue = queue.then(async () => {
    try {
      segmenter ??= load()
      const result = (await segmenter).segment(image)
      // The first mask is the background.
      const mask = result.confidenceMasks[0]
      const background = mask.getAsFloat32Array()
      const data = new Uint8Array(background.length)
      for (let i = 0; i < data.length; i++) data[i] = Math.round(Math.min(1, Math.max(0, (0.9 - background[i]) / 0.8)) * 255)
      const matte = { data, width: mask.width, height: mask.height }
      result.close()
      self.postMessage({ id, matte }, [data.buffer])
    } catch (error) {
      segmenter = null
      self.postMessage({ id, error: String(error?.message ?? error) })
    } finally {
      image.close()
    }
  })
}
