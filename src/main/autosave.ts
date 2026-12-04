/** The recovery copy of unsaved work. */
import { app, ipcMain } from 'electron'
import { existsSync, rmSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseProject } from '../model/project'
import { projectPath, setProjectPath, shareFiles, writeSafely } from './project'

const file = () => join(app.getPath('userData'), 'autosave.json')

// Writes and deletions must happen in the order asked for.
let queue: Promise<unknown> = Promise.resolve()

export function clearAutosave(): void {
  ownsCopy = false
  queue = queue.then(() => rmSync(file(), { force: true }))
}

/** True once the copy on disk holds this session's work. */
let ownsCopy = false

/** For work thrown away on quitting. A copy from last time that was never looked at is kept. */
export function dropOwnAutosave(): void {
  if (ownsCopy) clearAutosave()
}

export function setUpAutosave(): void {
  ipcMain.handle('autosave:has', () => existsSync(file()))
  ipcMain.handle('autosave:write', (_event, content: string) => {
    const saved = JSON.stringify({ path: projectPath(), content })
    const written = queue.then(() => writeSafely(file(), saved))
    queue = written.catch(() => {})
    ownsCopy = true
    return written
  })
  ipcMain.handle('autosave:restore', async () => {
    await queue
    const { path, content } = JSON.parse(await readFile(file(), 'utf8')) as { path: string | null; content: string }
    const files = await shareFiles(parseProject(content).media.map((m) => m.path))
    setProjectPath(path)
    ownsCopy = true
    return { path, content, files }
  })
  ipcMain.handle('autosave:clear', async () => {
    clearAutosave()
    await queue
  })
}
