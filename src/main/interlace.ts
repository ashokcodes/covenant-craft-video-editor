/** Finds out whether a video is interlaced, by decoding its first pictures. */
import { execFile } from 'node:child_process'

const SAMPLE = 50

/** Reads the "showinfo" filter's log, which marks every frame progressive (P) or by its first field (T, B). */
export function mostlyInterlaced(log: string): boolean {
  const frames = [...log.matchAll(/\] n: *\d+ .*? i:([PTB]) /g)]
  return frames.filter((frame) => frame[1] !== 'P').length > frames.length / 2
}

/** False if it can't be told, for example for a file without video. */
export function isInterlaced(ffmpeg: string, input: string): Promise<boolean> {
  const args = ['-hide_banner', '-nostdin', '-i', input, '-map', '0:V:0?', '-frames:v', String(SAMPLE), '-vf', 'showinfo', '-f', 'null', '-']
  return new Promise((resolve) => {
    execFile(ffmpeg, args, { windowsHide: true, timeout: 60_000, maxBuffer: 4 * 1024 * 1024 }, (error, _out, log) =>
      resolve(!error && mostlyInterlaced(log)),
    )
  })
}
