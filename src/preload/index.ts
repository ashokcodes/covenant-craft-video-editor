import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { AiEvent, AiOutcome, AiRequest, HarnessInfo, ToolReply } from '../model/assistant'
import type { ConversionPlan } from '../model/media'
import type { OpenedProject } from '../model/project'

const api = {
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
  /** Location on disk of a file the user chose or dropped. Empty if it has none. */
  pathOf: (file: File): string => webUtils.getPathForFile(file),
  /** Makes a readable MP4 copy. Resolves to a URL for it. */
  convert: (id: string, path: string, plan: ConversionPlan): Promise<string> => ipcRenderer.invoke('media:convert', id, path, plan),
  /** Cancels a conversion, or deletes its finished copy. */
  release: (id: string): Promise<void> => ipcRenderer.invoke('media:release', id),
  onConvertProgress: (listener: (id: string, fraction: number) => void): void => {
    ipcRenderer.on('media:progress', (_event, id: string, fraction: number) => listener(id, fraction))
  },
  /** Asks for a project file and reads it. Null if cancelled. */
  openProject: (): Promise<OpenedProject | null> => ipcRenderer.invoke('project:open'),
  /** Saves to the current project file, asking for one if there is none or `saveAs` is set. Resolves to the path. */
  saveProject: (content: string, saveAs: boolean): Promise<string | null> => ipcRenderer.invoke('project:save', content, saveAs),
  /** Forgets the current project file. */
  newProject: (): Promise<void> => ipcRenderer.invoke('project:new'),
  /** Asks whether unsaved changes may be thrown away. */
  confirmDiscard: (): Promise<boolean> => ipcRenderer.invoke('project:confirm-discard'),
  /** Whether there is unsaved work from a session that didn't end properly. */
  hasAutosave: (): Promise<boolean> => ipcRenderer.invoke('autosave:has'),
  writeAutosave: (content: string): Promise<void> => ipcRenderer.invoke('autosave:write', content),
  restoreAutosave: (): Promise<{ path: string | null; content: string; files: Record<string, string> } | null> =>
    ipcRenderer.invoke('autosave:restore'),
  clearAutosave: (): Promise<void> => ipcRenderer.invoke('autosave:clear'),
  /** Asks where to export to. Null if cancelled. */
  beginExport: (suggestedName: string): Promise<{ token: number; path: string } | null> =>
    ipcRenderer.invoke('export:begin', suggestedName),
  writeExport: (token: number, data: Uint8Array, position: number): Promise<void> =>
    ipcRenderer.invoke('export:write', token, data, position),
  /** Keeps the finished file, or throws away a failed one. */
  endExport: (token: number, keep: boolean, encodeAudio = false): Promise<void> => ipcRenderer.invoke('export:end', token, keep, encodeAudio),
  /** The AI tools found on this computer, with their models. */
  aiHarnesses: (): Promise<HarnessInfo[]> => ipcRenderer.invoke('ai:harnesses'),
  aiRun: (request: AiRequest): Promise<AiOutcome> => ipcRenderer.invoke('ai:run', request),
  aiStop: (): Promise<void> => ipcRenderer.invoke('ai:stop'),
  onAiEvent: (listener: (event: AiEvent) => void): void => {
    ipcRenderer.on('ai:event', (_event, message: AiEvent) => listener(message))
  },
  onAiTool: (listener: (id: number, name: string, args: Record<string, unknown>) => void): void => {
    ipcRenderer.on('ai:tool', (_event, id: number, name: string, args: Record<string, unknown>) => listener(id, name, args))
  },
  aiToolResult: (id: number, reply: ToolReply): void => ipcRenderer.send('ai:toolResult', id, reply),
  /** Opens a web or mail address in the user's own programs. */
  openLink: (url: string): Promise<void> => ipcRenderer.invoke('link:open', url),
  /** Resolves to a test clip when the app was started by the self-test, otherwise null. */
  selfTestInput: (): Promise<Uint8Array<ArrayBuffer> | null> => ipcRenderer.invoke('selftest:input'),
  selfTestDone: (report: unknown, exported: ArrayBuffer | null): Promise<void> =>
    ipcRenderer.invoke('selftest:done', report, exported),
}

export type Api = typeof api

contextBridge.exposeInMainWorld('api', api)
