/** The files of the person cut-out: the model, and the runtime that runs it. Only these can be read. */
import { app } from 'electron'
import { join } from 'node:path'

const MODEL = 'selfie_multiclass_256x256.tflite'

const FILES: Record<string, { folder: 'runtime' | 'wasm' | 'model'; type: string }> = {
  'vision_bundle.cjs': { folder: 'runtime', type: 'text/javascript' },
  'vision_wasm_internal.js': { folder: 'wasm', type: 'text/javascript' },
  'vision_wasm_internal.wasm': { folder: 'wasm', type: 'application/wasm' },
  [MODEL]: { folder: 'model', type: 'application/octet-stream' },
}

export function segmentationFile(name: string): { path: string; type: string } | undefined {
  if (!Object.hasOwn(FILES, name)) return undefined
  const { folder, type } = FILES[name]
  if (app.isPackaged) return { path: join(process.resourcesPath, 'segmentation', name), type }
  const root = app.getAppPath()
  const runtime = join(root, 'node_modules', '@mediapipe', 'tasks-vision')
  const folders = { runtime, wasm: join(runtime, 'wasm'), model: join(root, 'resources', 'segmentation') }
  return { path: join(folders[folder], name), type }
}
