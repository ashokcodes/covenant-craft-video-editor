/** Converts files the app can't read into MP4 copies, using ffmpeg as a separate process. */
import { app, ipcMain, net, protocol } from 'electron'
import { type ChildProcess, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createReadStream, rmSync } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import type { ConversionPlan } from '../model/media'
import { findFfmpeg } from './ffmpeg'
import { projectFile } from './project'

interface Job {
  output: string
  process: ChildProcess | null
  cancelled: boolean
  done: boolean
}

const SCHEME = 'media'
// Hardware encoders first; Media Foundation and OpenH264 work without a supported GPU.
const H264_ENCODERS = ['h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_mf', 'libopenh264']

const jobs = new Map<string, Job>()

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
  const path = url.host === 'file' ? projectFile(key) : job?.done ? job.output : undefined
  const size = path ? (await stat(path).catch(() => null))?.size : undefined
  if (!path || !size) return new Response(null, { status: 404, headers })

  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('Range') ?? '')
  const start = range ? Number(range[1]) : 0
  const end = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1
  if (start > end) return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } })

  Object.assign(headers, {
    'Accept-Ranges': 'bytes',
    'Content-Type': job ? 'video/mp4' : 'application/octet-stream',
    'Content-Length': String(end - start + 1),
  })
  if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`
  const body = request.method === 'HEAD' ? null : (Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream)
  return new Response(body, { status: range ? 206 : 200, headers })
}

function ffmpegArguments(input: string, output: string, plan: ConversionPlan, encoder: string): string[] {
  const video =
    plan.video === 'copy'
      ? ['-c:v', 'copy']
      : ['-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p', '-c:v', encoder, '-b:v', '20M', '-g', '60']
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
  const folder = join(app.getPath('userData'), 'converted')
  await mkdir(folder, { recursive: true })
  const job: Job = { output: join(folder, `${randomUUID()}.mp4`), process: null, cancelled: false, done: false }
  jobs.set(id, job)
  const partial = `${job.output}.part`
  try {
    let failure: unknown
    for (const encoder of plan.video === 'copy' ? [''] : H264_ENCODERS) {
      if (job.cancelled) break
      try {
        await run(job, ffmpegArguments(input, partial, plan, encoder), onProgress)
        await rename(partial, job.output)
        job.done = true
        return `${SCHEME}://converted/${id}`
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

async function release(id: string): Promise<void> {
  const job = jobs.get(id)
  if (!job) return
  job.cancelled = true
  job.process?.kill()
  // An unfinished job cleans up after itself once ffmpeg exits.
  if (!job.done) return
  jobs.delete(id)
  await rm(job.output, { force: true, maxRetries: 5 })
}

/** Must run after the app is ready. */
export function setUpConversion(): void {
  protocol.handle(SCHEME, serve)
  ipcMain.handle('media:convert', (event, id: string, input: string, plan: ConversionPlan) =>
    convert(id, input, plan, (fraction) => {
      if (!event.sender.isDestroyed()) event.sender.send('media:progress', id, fraction)
    }),
  )
  ipcMain.handle('media:release', (_event, id: string) => release(id))
  // Converted copies only last as long as the session.
  app.on('will-quit', () => {
    for (const job of jobs.values()) {
      job.cancelled = true
      job.process?.kill()
      for (const path of [job.output, `${job.output}.part`]) {
        try {
          rmSync(path, { force: true, maxRetries: 10, retryDelay: 50 })
        } catch (error) {
          console.warn('Could not delete a converted file', error)
        }
      }
    }
  })
}
