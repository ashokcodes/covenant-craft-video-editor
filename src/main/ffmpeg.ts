import { app } from 'electron'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/** Looks for the bundled copy first, then a developer install. Falls back to PATH. */
export function findFfmpeg(): string {
  const candidates = [join(process.resourcesPath, 'ffmpeg', 'ffmpeg.exe')]
  if (!app.isPackaged) {
    if (process.env.FFMPEG_DIR) candidates.push(join(process.env.FFMPEG_DIR, 'bin', 'ffmpeg.exe'))
    const packages = join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WinGet', 'Packages')
    if (existsSync(packages)) {
      for (const name of readdirSync(packages).filter((n) => n.startsWith('BtbN.FFmpeg.LGPL'))) {
        for (const entry of readdirSync(join(packages, name), { withFileTypes: true })) {
          if (entry.isDirectory()) candidates.push(join(packages, name, entry.name, 'bin', 'ffmpeg.exe'))
        }
      }
    }
  }
  return candidates.find((path) => existsSync(path)) ?? 'ffmpeg'
}
