/**
 * Converts files the app can't read into MP4 copies, using ffmpeg as a separate process.
 * Finished copies are kept, so opening a project again doesn't convert its files again.
 */
import { app, ipcMain, net, protocol } from 'electron'
import { type ChildProcess, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, rmSync } from 'node:fs'
import { mkdir, readdir, rename, rm, stat, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import type { ConversionPlan } from '../model/media'
import { findFfmpeg } from './ffmpeg'
import { isInterlaced } from './interlace'
import { projectFile } from './project'
import { segmentationFile } from './segmentation'

interface Job {
  output: string
  /** Where ffmpeg writes until the copy is complete. */
  partial: string
  process: ChildProcess | null
  cancelled: boolean
  done: boolean
}

const SCHEME = 'media'
// Hardware encoders first; Media Foundation and OpenH264 work without a supported GPU.
const H264_ENCODERS = ['h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_mf', 'libopenh264']

/** Copies not used for this long are deleted. */
const KEEP_MS = 30 * 24 * 60 * 60 * 1000

const jobs = new Map<string, Job>()

const convertedFolder = (): string => join(app.getPath('userData'), 'converted')

/** A conversion plan, adjusted for what only ffmpeg can tell about the file. */
type Recipe = ConversionPlan & { deinterlace: boolean }

/** The same name for as long as the file and the way it's converted stay the same. */
async function copyName(input: string, plan: Recipe): Promise<string> {
  const { size, mtimeMs } = await stat(input)
  const key = JSON.stringify([input, size, mtimeMs, plan.video, plan.audio, ...(plan.deinterlace ? ['deinterlace'] : [])])
  return `${createHash('sha256').update(key).digest('hex').slice(0, 32)}.mp4`
}

/** Removes old copies, and anything left half written by a crash. */
async function tidy(): Promise<void> {
  const folder = convertedFolder()
  for (const name of await readdir(folder).catch(() => [])) {
    const path = join(folder, name)
    const info = await stat(path).catch(() => null)
    if (info && (name.endsWith('.part') || Date.now() - info.mtimeMs > KEEP_MS)) await rm(path, { force: true })
  }
}

/** Must run before the app is ready. */
export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
  ])
}

/** Serves finished conversions and the files of opened projects, with byte-range support. */
async function serve(request: Request): Promise<Response> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Range',
    'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
  }
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
  const url = new URL(request.url)
  const key = url.pathname.slice(1)
  const job = url.host === 'converted' ? jobs.get(key) : undefined
  const asset = url.host === 'asset' ? segmentationFile(key) : undefined
  const path = asset ? asset.path : url.host === 'file' ? projectFile(key) : job?.done ? job.output : undefined
  const size = path ? (await stat(path).catch(() => null))?.size : undefined
  if (!path || !size) return new Response(null, { status: 404, headers })

  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('Range') ?? '')
  const start = range ? Number(range[1]) : 0
  const end = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1
  if (start > end) return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } })

  Object.assign(headers, {
    'Accept-Ranges': 'bytes',
    'Content-Type': asset?.type ?? (job ? 'video/mp4' : 'application/octet-stream'),
    'Content-Length': String(end - start + 1),
  })
  if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`
  const body = request.method === 'HEAD' ? null : (Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream)
  return new Response(body, { status: range ? 206 : 200, headers })
}

function ffmpegArguments(input: string, output: string, plan: Recipe, encoder: string): string[] {
  // Each half-picture of interlaced video becomes a whole one, which keeps all of the movement.
  const filters = [...(plan.deinterlace ? ['bwdif=mode=send_field:deint=all'] : []), 'scale=trunc(iw/2)*2:trunc(ih/2)*2', 'format=yuv420p']
  const video =
    plan.video === 'copy'
      ? ['-c:v', 'copy']
      : ['-vf', filters.join(','), '-c:v', encoder, '-b:v', '20M', '-g', '60']
  const audio = plan.audio === 'copy' ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '192k', '-ac', '2']
  // "V" skips cover art, which would otherwise be treated as the video.
  return ['-hide_banner', '-nostdin', '-y', '-i', input, '-map', '0:V:0?', '-map', '0:a:0?', ...video, ...audio,
    '-progress', 'pipe:1', '-nostats', '-f', 'mp4', output]
}

function run(job: Job, args: string[], onProgress: (fraction: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(findFfmpeg(), args, { windowsHide: true })
    job.process = child
    let log = ''
    let duration = 0
    child.stderr.on('data', (data: Buffer) => {
      log = (log + data.toString()).slice(-4000)
      const match = !duration && /Duration: (\d+):(\d+):([\d.]+)/.exec(log)
      if (match) duration = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])
    })
    child.stdout.on('data', (data: Buffer) => {
      const time = [...data.toString().matchAll(/out_time_us=(\d+)/g)].at(-1)
      if (time && duration) onProgress(Math.min(1, Number(time[1]) / 1_000_000 / duration))
    })
    child.on('error', (error: NodeJS.ErrnoException) =>
      reject(error.code === 'ENOENT' ? new Error("ffmpeg.exe wasn't found, so this file can't be converted") : error),
    )
    child.on('close', (code) => {
      job.process = null
      if (code === 0) resolve()
      else reject(new Error(log.trim().split('\n').at(-1) || `ffmpeg exited with code ${code}`))
    })
  })
}

async function convert(id: string, input: string, plan: ConversionPlan, onProgress: (fraction: number) => void): Promise<string> {
  const folder = convertedFolder()
  await mkdir(folder, { recursive: true })
  // Interlaced video has to be re-encoded: copied as it is, it combs and may not play.
  const deinterlace = await isInterlaced(findFfmpeg(), input)
  const recipe: Recipe = { ...plan, video: deinterlace ? 'encode' : plan.video, deinterlace }
  const output = join(folder, await copyName(input, recipe))
  const partial = `${output}.${randomUUID()}.part`
  const job: Job = { output, partial, process: null, cancelled: false, done: false }
  jobs.set(id, job)
  const url = `${SCHEME}://converted/${id}`
  // Only complete copies have the final name.
  if ((await stat(output).catch(() => null))?.size) {
    const now = new Date()
    await utimes(output, now, now)
    job.done = true
    return url
  }
  try {
    let failure: unknown
    for (const encoder of recipe.video === 'copy' ? [''] : H264_ENCODERS) {
      if (job.cancelled) break
      try {
        await run(job, ffmpegArguments(input, partial, recipe, encoder), onProgress)
        await rename(partial, job.output)
        job.done = true
        return url
      } catch (error) {
        failure = error
      }
    }
    throw job.cancelled ? new Error('Conversion cancelled') : failure
  } catch (error) {
    jobs.delete(id)
    await rm(partial, { force: true, maxRetries: 5 })
    throw error
  }
}

function release(id: string): void {
  const job = jobs.get(id)
  if (!job) return
  job.cancelled = true
  job.process?.kill()
  // An unfinished job cleans up after itself once ffmpeg exits. A finished copy is kept.
  if (job.done) jobs.delete(id)
}

/** Must run after the app is ready. */
export function setUpConversion(): void {
  protocol.handle(SCHEME, serve)
  void tidy().catch((error) => console.warn('Could not tidy the converted files', error))
  ipcMain.handle('media:convert', (event, id: string, input: string, plan: ConversionPlan) =>
    convert(id, input, plan, (fraction) => {
      if (!event.sender.isDestroyed()) event.sender.send('media:progress', id, fraction)
    }),
  )
  ipcMain.handle('media:release', (_event, id: string) => release(id))
  // Unfinished conversions are thrown away.
  app.on('will-quit', () => {
    for (const job of jobs.values()) {
      if (job.done) continue
      job.cancelled = true
      job.process?.kill()
      try {
        rmSync(job.partial, { force: true, maxRetries: 10, retryDelay: 50 })
      } catch (error) {
        console.warn('Could not delete a converted file', error)
      }
    }
  })
}
