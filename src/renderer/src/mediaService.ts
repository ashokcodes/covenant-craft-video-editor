import { MediaClient } from './mediaClient'

let preview: MediaClient | null = null
let importer: MediaClient | null = null
let waveforms: MediaClient | null = null

/** Worker that holds the open video, used for preview and export. */
export const previewWorker = (): MediaClient => (preview ??= new MediaClient())

/** Separate worker for imports, so thumbnails don't slow down scrubbing. */
export const importWorker = (): MediaClient => (importer ??= new MediaClient())

/** Reading a whole file's sound takes a while, so it gets a worker too. */
export const waveformWorker = (): MediaClient => (waveforms ??= new MediaClient())
