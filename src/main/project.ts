/** Reading and writing project files. Paths are only ever chosen through system dialogs. */
import { BrowserWindow, dialog, ipcMain } from 'electron'
import { randomUUID } from 'node:crypto'
import { readFile, rename, stat, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { type OpenedProject, PROJECT_EXTENSION, parseProject } from '../model/project'

const filters = [{ name: 'Covenant Craft project', extensions: [PROJECT_EXTENSION] }]
/** Media files that opened projects refer to, which the page may read. */
const files = new Map<string, string>()
let currentPath: string | null = null

export const projectFile = (token: string): string | undefined => files.get(token)
export const projectPath = (): string | null => currentPath
export const setProjectPath = (path: string | null): void => void (currentPath = path)

/** Makes each file that still exists readable by the page. */
export async function shareFiles(paths: string[]): Promise<Record<string, string>> {
  const urls: Record<string, string> = {}
  for (const path of paths) {
    if (!(await stat(path).catch(() => null))?.isFile()) continue
    const token = randomUUID()
    files.set(token, path)
    urls[path] = `media://file/${token}`
  }
  return urls
}

/** Returns true if the user agrees to lose unsaved changes. Test runs always agree. */
export function confirmDiscard(window: BrowserWindow, action: string): boolean {
  if (process.env.VE_NO_PROMPT || process.env.VE_SELFTEST) return true
  const choice = dialog.showMessageBoxSync(window, {
    type: 'warning',
    message: 'There are unsaved changes.',
    buttons: [action, 'Cancel'],
    defaultId: 1,
    cancelId: 1,
  })
  return choice === 0
}

/** Writes in one step, so a crash can't leave half a file. */
export async function writeSafely(path: string, content: string): Promise<void> {
  await writeFile(`${path}.tmp`, content, 'utf8')
  await rename(`${path}.tmp`, path)
}

export function setUpProjects(): void {
  ipcMain.handle('project:open', async (event): Promise<OpenedProject | null> => {
    const window = BrowserWindow.fromWebContents(event.sender)!
    const { canceled, filePaths } = await dialog.showOpenDialog(window, { filters, properties: ['openFile'] })
    if (canceled || !filePaths[0]) return null
    const content = await readFile(filePaths[0], 'utf8')
    const project = parseProject(content)
    const urls = await shareFiles(project.media.map((m) => m.path))
    currentPath = filePaths[0]
    return { path: currentPath, content, files: urls }
  })

  ipcMain.handle('project:save', async (event, content: string, saveAs: boolean) => {
    let path = saveAs ? null : currentPath
    if (!path) {
      const window = BrowserWindow.fromWebContents(event.sender)!
      const { canceled, filePath } = await dialog.showSaveDialog(window, {
        filters,
        defaultPath: currentPath ? basename(currentPath) : `Untitled.${PROJECT_EXTENSION}`,
      })
      if (canceled || !filePath) return null
      path = filePath
    }
    await writeSafely(path, content)
    currentPath = path
    return path
  })

  ipcMain.handle('project:new', () => {
    currentPath = null
  })
  ipcMain.handle('project:confirm-discard', (event) => confirmDiscard(BrowserWindow.fromWebContents(event.sender)!, 'Discard changes'))
}
