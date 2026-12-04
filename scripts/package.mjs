// Builds the Windows installer into dist/, with FFmpeg bundled beside the app.
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { Platform, build } from 'electron-builder'

/** The folder of an LGPL build of FFmpeg: FFMPEG_DIR, or the one installed by winget. */
function findFfmpeg() {
  const candidates = process.env.FFMPEG_DIR ? [process.env.FFMPEG_DIR] : []
  const packages = join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WinGet', 'Packages')
  if (existsSync(packages)) {
    for (const pkg of readdirSync(packages).filter((n) => n.startsWith('BtbN.FFmpeg.LGPL'))) {
      for (const entry of readdirSync(join(packages, pkg), { withFileTypes: true })) {
        if (entry.isDirectory()) candidates.push(join(packages, pkg, entry.name))
      }
    }
  }
  const found = candidates.find((dir) => existsSync(join(dir, 'bin', 'ffmpeg.exe')) && /lgpl/i.test(dir))
  if (!found) throw new Error('No LGPL build of FFmpeg found. Install BtbN.FFmpeg.LGPL.Shared or set FFMPEG_DIR.')
  return found
}

const source = findFfmpeg()
const bundle = resolve('dist', 'ffmpeg')
rmSync(bundle, { recursive: true, force: true })
mkdirSync(bundle, { recursive: true })
for (const name of readdirSync(join(source, 'bin'))) {
  if (name === 'ffmpeg.exe' || name.endsWith('.dll')) copyFileSync(join(source, 'bin', name), join(bundle, name))
}
const license = [join(source, 'LICENSE.txt'), join(dirname(source), 'LICENSE.txt')].find(existsSync)
if (!license) throw new Error(`No LICENSE.txt found near ${source}`)
copyFileSync(license, join(bundle, 'LICENSE.txt'))
writeFileSync(
  join(bundle, 'NOTICE.txt'),
  `This folder holds FFmpeg (https://ffmpeg.org), run by the editor as a separate program to convert files.
It is licensed under the GNU Lesser General Public License; see LICENSE.txt.
Build: ${source.split(/[\\/]/).at(-1)}
Source code and build scripts: https://github.com/BtbN/FFmpeg-Builds and https://git.ffmpeg.org/ffmpeg.git
You may replace these files with your own build of FFmpeg.
`,
)

await build({
  targets: Platform.WINDOWS.createTarget(process.argv.includes('--dir') ? 'dir' : 'nsis'),
  publish: 'never',
  config: {
    appId: 'com.covenantcraft.videoeditor',
    productName: 'Covenant Craft Video Editor',
    win: { icon: 'build/icon.ico' },
    directories: { output: 'dist' },
    // The page is bundled by Vite, so no packages are needed at run time.
    files: ['out/**', 'package.json', '!node_modules/**'],
    extraResources: [
      { from: bundle, to: 'ffmpeg' },
      // Background blur: the model, and the runtime that runs it.
      { from: 'resources/segmentation', to: 'segmentation' },
      { from: 'node_modules/@mediapipe/tasks-vision', to: 'segmentation', filter: ['vision_bundle.cjs'] },
      { from: 'node_modules/@mediapipe/tasks-vision/wasm', to: 'segmentation', filter: ['vision_wasm_internal.*'] },
    ],
    nsis: { oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true },
  },
})
