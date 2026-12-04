/** Receives an exported video piece by piece. It only takes its real name once complete. */
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { type ChildProcess, execFile } from 'node:child_process'
import { rmSync } from 'node:fs'
import { type FileHandle, open, rename, rm } from 'node:fs/promises'
import { findFfmpeg } from './ffmpeg'

interface Target {
  path: string
  file: FileHandle
  /** FFmpeg, while it is finishing the sound. */
  encoder?: ChildProcess
  cancelled?: boolean
}

const targets = new Map<number, Target>()
let nextToken = 1

const partial = (path: string) => `${path}.part`
const encoded = (path: string) => `${path}.aac.part`

/** Copies an MP4, turning its sound into AAC. The picture is left as it is. */
export function encodeAac(input: string, output: string, started: (process: ChildProcess) => void = () => {}): Promise<void> {
  const args = ['-hide_banner', '-nostdin', '-v', 'error', '-y', '-i', input, '-map', '0:v:0', '-map', '0:a:0',
    '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-f', 'mp4', output]
  return new Promise((resolve, reject) => {
    const child = execFile(findFfmpeg(), args, { windowsHide: true, maxBuffer: 1 << 24 }, (error, _stdout, stderr) => {
      if (!error) return resolve()
      const missing = (error as NodeJS.ErrnoException).code === 'ENOENT'
      reject(new Error(missing ? "FFmpeg wasn't found, and it is needed to encode the sound" : stderr.trim().split('\n').at(-1) || error.message))
    })
    started(child)
  })
}

export function setUpExport(): void {
  ipcMain.handle('export:begin', async (event, suggestedName: string) => {
    const window = BrowserWindow.fromWebContents(event.sender)!
    const { canceled, filePath } = await dialog.showSaveDialog(window, {
      defaultPath: suggestedName,
      filters: [{ name: 'MP4 video', extensions: ['mp4'] }],
    })
    if (canceled || !filePath) return null
    const token = nextToken++
    targets.set(token, { path: filePath, file: await open(partial(filePath), 'w') })
    return { token, path: filePath }
  })

  ipcMain.handle('export:write', async (_event, token: number, data: Uint8Array, position: number) => {
    const target = targets.get(token)
    if (!target) throw new Error('The export was already closed')
    for (let written = 0; written < data.byteLength; ) {
      written += (await target.file.write(data, written, data.byteLength - written, position + written)).bytesWritten
    }
  })

  ipcMain.handle('export:end', async (_event, token: number, keep: boolean, encodeAudio = false) => {
    const target = targets.get(token)
    if (!target) return
    // Giving up while the sound is being finished: stop FFmpeg, and let that call clean up.
    if (target.encoder) {
      if (!keep) {
        target.cancelled = true
        target.encoder.kill()
      }
      return
    }
    await target.file.close()
    let finished = partial(target.path)
    try {
      if (keep && encodeAudio) {
        finished = encoded(target.path)
        await encodeAac(partial(target.path), finished, (child) => (target.encoder = child))
      }
      if (keep && !target.cancelled) await rename(finished, target.path)
    } catch (error) {
      throw target.cancelled ? new Error('Export cancelled') : error
    } finally {
      targets.delete(token)
      await Promise.all([partial(target.path), encoded(target.path)].map((path) => rm(path, { force: true, maxRetries: 5 })))
    }
    if (target.cancelled) throw new Error('Export cancelled')
  })

  // Quitting in the middle of an export leaves nothing behind.
  app.on('will-quit', () => {
    for (const { path, encoder } of targets.values()) {
      encoder?.kill()
      for (const file of [partial(path), encoded(path)]) {
        try {
          rmSync(file, { force: true, maxRetries: 10, retryDelay: 50 })
        } catch (error) {
          console.warn('Could not delete an unfinished export', error)
        }
      }
    }
  })
}
