/** Receives an exported video piece by piece. It only takes its real name once complete. */
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { rmSync } from 'node:fs'
import { type FileHandle, open, rename, rm } from 'node:fs/promises'

interface Target {
  path: string
  file: FileHandle
}

const targets = new Map<number, Target>()
let nextToken = 1

const partial = (path: string) => `${path}.part`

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

  ipcMain.handle('export:end', async (_event, token: number, keep: boolean) => {
    const target = targets.get(token)
    if (!target) return
    targets.delete(token)
    await target.file.close()
    if (keep) await rename(partial(target.path), target.path)
    else await rm(partial(target.path), { force: true })
  })

  // Quitting in the middle of an export leaves nothing behind.
  app.on('will-quit', () => {
    for (const { path } of targets.values()) {
      try {
        rmSync(partial(path), { force: true, maxRetries: 10, retryDelay: 50 })
      } catch (error) {
        console.warn('Could not delete an unfinished export', error)
      }
    }
  })
}
