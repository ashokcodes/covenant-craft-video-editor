import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, shell } from 'electron'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setUpAssistant } from './ai'
import { dropOwnAutosave, setUpAutosave } from './autosave'
import { registerMediaScheme, setUpConversion } from './convert'
import { encodeAac, setUpExport } from './exportFile'
import { confirmDiscard, setUpProjects } from './project'

const selfTestFile = process.env.VE_SELFTEST
const selfTestOutput = process.env.VE_SELFTEST_OUT ?? join(process.cwd(), 'test-output')

// Keep test runs away from the user's saved layout.
if (selfTestFile) app.setPath('userData', join(selfTestOutput, 'profile'))

// The menu bar is drawn by the app itself so that it matches the dark theme.
Menu.setApplicationMenu(null)
registerMediaScheme()
// Chromium leaves WebGPU off on Linux. Grading, lookup tables and grain need it.
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('enable-unsafe-webgpu')
  // These three go together: plain Vulkan loses the device while allocating memory.
  app.commandLine.appendSwitch('enable-features', 'Vulkan,VulkanFromANGLE,DefaultANGLEVulkan')
  app.commandLine.appendSwitch('use-angle', 'vulkan')
}
nativeTheme.themeSource = 'dark'

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#181818',
    // The packaged app takes its icon from the program file.
    ...(!app.isPackaged && { icon: join(__dirname, '../../build/icon.png') }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Playback must keep feeding audio when the window is hidden.
      backgroundThrottling: false,
    },
  })

  // The app is a single local page: block popups and navigation away from it.
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())

  if (!app.isPackaged) {
    window.webContents.on('before-input-event', (_event, input) => {
      if (input.type === 'keyDown' && input.key === 'F12') window.webContents.toggleDevTools()
    })
  }

  // The page refuses to unload while there are unsaved changes.
  window.webContents.on('will-prevent-unload', (event) => {
    if (!confirmDiscard(window, 'Quit without saving')) return
    // Work thrown away on purpose isn't offered back.
    dropOwnAutosave()
    event.preventDefault()
  })

  // If the page crashes, start it again. Unsaved work is offered back from the recovery copy.
  window.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit' || window.isDestroyed()) return
    console.error('The page stopped:', details.reason)
    if (!process.env.VE_NO_PROMPT) {
      dialog.showErrorBox('The editor stopped unexpectedly', `It will now restart. (${details.reason})`)
    }
    window.webContents.reload()
  })

  if (selfTestFile) {
    window.webContents.on('console-message', (event) => console.log(`[renderer] ${event.message}`))
  }

  const devServer = process.env.ELECTRON_RENDERER_URL
  if (!app.isPackaged && devServer) void window.loadURL(devServer)
  else void window.loadFile(join(__dirname, '../renderer/index.html'))
}

ipcMain.handle('selftest:input', () => (selfTestFile ? readFile(selfTestFile) : null))

ipcMain.handle('selftest:done', async (event, report: unknown, exported: ArrayBuffer | null) => {
  if (!selfTestFile) return
  await mkdir(selfTestOutput, { recursive: true })
  await writeFile(join(selfTestOutput, 'report.json'), JSON.stringify(report, null, 2))
  if (exported) {
    const output = join(selfTestOutput, 'export.mp4')
    const later = (report as { export?: { encodeAudioLater?: boolean } }).export?.encodeAudioLater
    await writeFile(later ? `${output}.pcm.mp4` : output, new Uint8Array(exported))
    if (later) await encodeAac(`${output}.pcm.mp4`, output).catch((error) => console.error(error))
  }
  const screenshot = await event.sender.capturePage()
  await writeFile(join(selfTestOutput, 'window.png'), screenshot.toPNG())
  app.quit()
})

// A second copy would share the recovery file and settings, so it hands over to the first.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const window = BrowserWindow.getAllWindows()[0]
    if (window?.isMinimized()) window.restore()
    window?.focus()
  })
  void app.whenReady().then(() => {
    setUpConversion()
    setUpProjects()
    setUpAutosave()
    setUpExport()
    setUpAssistant()
    // Only addresses that a browser or mail program handles; never files or other schemes.
    ipcMain.handle('link:open', async (_event, url: unknown) => {
      const address = typeof url === 'string' ? URL.parse(url) : null
      if (address && ['http:', 'https:', 'mailto:'].includes(address.protocol)) await shell.openExternal(address.href)
    })
    createWindow()
  })
}
app.on('window-all-closed', () => app.quit())
