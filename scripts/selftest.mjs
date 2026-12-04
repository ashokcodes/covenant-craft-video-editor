// Generates a numbered test clip, runs the built app against it, then verifies the exported frames.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

const BITS = 10
const FRAMES = 600
const outDir = resolve('test-output')
const clip = join(outDir, 'numbered.mp4')

function findFfmpeg(name) {
  if (process.env.FFMPEG_DIR) {
    const path = join(process.env.FFMPEG_DIR, 'bin', `${name}.exe`)
    if (existsSync(path)) return path
  }
  const packages = join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WinGet', 'Packages')
  if (existsSync(packages)) {
    for (const pkg of readdirSync(packages).filter((n) => n.startsWith('BtbN.FFmpeg'))) {
      for (const build of readdirSync(join(packages, pkg), { withFileTypes: true }).filter((e) => e.isDirectory())) {
        const path = join(packages, pkg, build.name, 'bin', `${name}.exe`)
        if (existsSync(path)) return path
      }
    }
  }
  return name
}

const ffmpeg = findFfmpeg('ffmpeg')
const ffprobe = findFfmpeg('ffprobe')

rmSync(outDir, { recursive: true, force: true })
mkdirSync(outDir, { recursive: true })

// 1080p with B-frames and a long keyframe interval makes seeking and playback a real test.
const source = `color=c=black:s=${BITS}x2:r=30000/1001,format=gray,geq=lum='255*mod(floor(N/pow(2,X)),2)',scale=1920:1080:flags=neighbor,setsar=1`
// A short beep at the start of every second, to measure picture and sound sync.
const beeps = 'aevalsrc=0.8*sin(2*PI*1000*t)*lt(mod(t\\,1)\\,0.1)*gte(t\\,0.5):s=48000:d=20.02'
const encode = (codec, extra) =>
  spawnSync(
    ffmpeg,
    ['-y', '-v', 'error', '-f', 'lavfi', '-i', source, '-f', 'lavfi', '-i', beeps,
      '-frames:v', String(FRAMES), '-shortest', '-pix_fmt', 'yuv420p', '-c:v', codec, ...extra,
      '-g', '90', '-b:v', '8M', '-c:a', 'aac', '-ac', '2', clip],
    { stdio: 'inherit' },
  ).status === 0
// The last two are for Linux.
if (!encode('h264_nvenc', ['-bf', '3']) && !encode('h264_mf', []) && !encode('libx264', ['-bf', '3']) && !encode('libopenh264', [])) throw new Error('Could not create the test clip')

const electron = createRequire(import.meta.url)('electron')
const env = { ...process.env, VE_SELFTEST: clip, VE_SELFTEST_OUT: outDir }
delete env.ELECTRON_RUN_AS_NODE
const run = spawnSync(electron, ['.'], { env, stdio: 'inherit', timeout: 180_000 })
if (run.status !== 0) throw new Error(`Electron exited with ${run.status ?? run.signal}`)

const report = JSON.parse(readFileSync(join(outDir, 'report.json'), 'utf8'))
console.log(JSON.stringify(report, null, 2))
const failures = []
if (report.error) failures.push(report.error)
if (report.info?.width !== 1920 || report.info?.height !== 1080) failures.push('the test clip is not 1920x1080')
if (report.info?.frameCount !== FRAMES) failures.push(`expected ${FRAMES} frames, found ${report.info?.frameCount}`)
if (report.seek?.wrong.length !== 0) failures.push('some seeks landed on the wrong frame')

const playback = report.playback
if (playback) {
  for (const name of ['forward', 'afterSeek', 'double', 'reverse']) {
    const run = playback[name]
    if (run.error) failures.push(`${name} playback: ${run.error}`)
    if (run.wrongFrames) failures.push(`${name} playback showed ${run.wrongFrames} wrong frames`)
    if (run.outOfOrder) failures.push(`${name} playback showed frames out of order`)
  }
  const near = (value, target, within) => Math.abs(value - target) <= within
  if (!near(playback.forward.reached, 5.9, 0.4)) failures.push(`forward playback reached ${playback.forward.reached}s, expected about 5.9s`)
  if (playback.forward.dropped > playback.forward.frames * 0.05) failures.push('forward playback dropped over 5% of frames')
  if (playback.forward.frames < 160) failures.push(`forward playback showed only ${playback.forward.frames} frames`)
  if (!near(playback.double.reached, 5.8, 0.8)) failures.push(`2x playback reached ${playback.double.reached}s, expected about 5.8s`)
  if (!near(playback.reverse.reached, 7.2, 0.8)) failures.push(`reverse playback reached ${playback.reverse.reached}s, expected about 7.2s`)
  for (const name of ['forward', 'afterSeek']) {
    const sync = playback[name].syncMs
    if (sync.length < 2) failures.push(`${name} playback: beeps were not heard`)
    // Broadcast tolerance for lip sync is roughly -45 to +125 ms; hold a tighter line here.
    if (sync.some((s) => Math.abs(s.lag) > 45)) failures.push(`${name} playback is out of sync`)
  }
} else {
  failures.push('playback was not tested')
}

const timeline = report.sequence
if (timeline) {
  if (timeline.wrongSeeks.length) failures.push('timeline seeks showed the wrong frames')
  for (const name of ['forward', 'reverse']) {
    if (timeline[name].error) failures.push(`timeline ${name} playback: ${timeline[name].error}`)
    if (timeline[name].wrong.length) failures.push(`timeline ${name} playback showed ${timeline[name].wrong.length} wrong frames`)
  }
  const { forward, reverse } = timeline
  if (!forward.ended || forward.frames < 170) failures.push(`timeline playback showed ${forward.frames} of 180 frames`)
  if (forward.dropped > 9) failures.push(`timeline playback dropped ${forward.dropped} frames`)
  if (forward.sync.some((s) => s.lag === null || Math.abs(s.lag) > 45)) failures.push('timeline playback is out of sync')
  if (reverse.outOfOrder || reverse.frames < 40) failures.push('timeline reverse playback misbehaved')
} else {
  failures.push('the timeline was not tested')
}

if (!report.compositing) failures.push('compositing was not tested')
else failures.push(...report.compositing.failures)

if (report.export) {
  const pcm = execFileSync(ffmpeg, ['-v', 'error', '-i', join(outDir, 'export.mp4'), '-map', '0:a', '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1 << 26 })
  const onsets = []
  for (let i = 0, quiet = 48000; i * 4 < pcm.length; i++) {
    if (Math.abs(pcm.readFloatLE(i * 4)) > 0.2) {
      if (quiet > 9600) onsets.push(i / 48000)
      quiet = 0
    } else quiet++
  }
  const startSeconds = (report.export.startIndex * 1001) / 30000
  const errors = onsets.map((at) => Math.round((at - (Math.round(at + startSeconds) - startSeconds)) * 1000))
  console.log(`exported beeps, ms from where the picture says they belong: ${errors.join(', ')}`)
  if (errors.length < 4 || errors.some((e) => Math.abs(e) > 30)) failures.push('exported sound is out of sync')
}

if (report.export) {
  const exported = join(outDir, 'export.mp4')
  const streams = JSON.parse(
    execFileSync(ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_name,width,height,duration', '-of', 'json', exported], {
      encoding: 'utf8',
    }),
  ).streams
  console.log('exported streams:', streams)
  // Decode with FFmpeg, an independent player, shrinking each frame to one pixel per stripe.
  const pixels = execFileSync(ffmpeg, ['-v', 'error', '-i', exported, '-map', '0:v', '-vf', `scale=${BITS}:1:flags=area,format=gray`, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'])
  const numbers = []
  for (let offset = 0; offset < pixels.length; offset += BITS) {
    let value = 0
    for (let bit = 0; bit < BITS; bit++) if (pixels[offset + bit] > 127) value |= 1 << bit
    numbers.push(value)
  }
  const { startIndex, videoFrames } = report.export
  console.log(`exported frames: ${numbers.length}, from ${numbers[0]} to ${numbers.at(-1)}`)
  if (numbers.length !== videoFrames || numbers.some((n, i) => n !== startIndex + i)) failures.push('exported frames do not match the source')
  if (!streams.some((s) => s.codec_name === 'h264')) failures.push('no H.264 stream in the export')
  const audio = streams.find((s) => s.codec_name === 'aac')
  if (!audio || Math.abs(Number(audio.duration) - 5) > 0.15) failures.push('AAC audio is missing or the wrong length')
} else {
  failures.push('nothing was exported')
}

if (failures.length) {
  console.error(`\nFAILED:\n- ${failures.join('\n- ')}`)
  process.exit(1)
}
console.log('\nPASSED')
