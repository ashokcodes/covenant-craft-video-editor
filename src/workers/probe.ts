import { type InputVideoTrack, VideoSampleSink } from 'mediabunny'
import { type ProbeResult, type StreamPlan, isImageName } from '../model/media'
import type { Source } from '../model/protocol'
import { toMicros } from '../model/time'
import { createInput } from './input'

const THUMBNAIL_WIDTH = 160
const THUMBNAIL_HEIGHT = 90
/** Codecs that can be moved into an MP4 file without re-encoding. */
const COPYABLE_VIDEO = ['avc', 'hevc', 'vp9', 'av1']

const NTSC_RATES = [24000 / 1001, 30000 / 1001, 60000 / 1001]

/** Rounds a measured frame rate to the standard one it almost certainly is. */
function standardRate(measured: number): number {
  const known = [...NTSC_RATES, 24, 25, 30, 48, 50, 60, 120].find((rate) => Math.abs(rate - measured) / rate < 0.0004)
  return known ?? Math.round(measured * 1000) / 1000
}

/** Draws a letterboxed thumbnail. */
async function thumbnail(width: number, height: number, draw: (c: OffscreenCanvasRenderingContext2D, x: number, y: number, w: number, h: number) => void) {
  const canvas = new OffscreenCanvas(THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT)
  const context = canvas.getContext('2d')!
  const scale = Math.min(THUMBNAIL_WIDTH / width, THUMBNAIL_HEIGHT / height)
  const w = width * scale
  const h = height * scale
  context.fillStyle = '#000'
  context.fillRect(0, 0, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT)
  draw(context, (THUMBNAIL_WIDTH - w) / 2, (THUMBNAIL_HEIGHT - h) / 2, w, h)
  return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 })
}

async function probeImage(source: Blob): Promise<ProbeResult> {
  const bitmap = await createImageBitmap(source).catch(() => {
    throw new Error("This image can't be read")
  })
  try {
    const { width, height } = bitmap
    return {
      status: 'ready',
      details: { kind: 'image', durationUs: 0, width, height, fps: null, videoCodec: null, audioCodec: null },
      thumbnail: await thumbnail(width, height, (c, x, y, w, h) => c.drawImage(bitmap, x, y, w, h)),
    }
  } finally {
    bitmap.close()
  }
}

async function videoThumbnail(track: InputVideoTrack, duration: number) {
  const first = await track.getFirstTimestamp()
  // A little way in, because many videos start on black.
  const sample = await new VideoSampleSink(track).getSample(Math.max(0, first) + Math.min(1, duration / 10))
  if (!sample) return null
  try {
    return await thumbnail(await track.getDisplayWidth(), await track.getDisplayHeight(), (c, x, y, w, h) => sample.draw(c, x, y, w, h))
  } finally {
    sample.close()
  }
}

export async function probe(source: Source, name: string): Promise<ProbeResult> {
  if (typeof source !== 'string' && isImageName(name)) return probeImage(source)

  const input = createInput(source)
  try {
    if (!(await input.canRead())) {
      return { status: 'convert', plan: { video: 'encode', audio: 'encode' }, reason: 'unsupported file type' }
    }
    const video = await input.getPrimaryVideoTrack()
    const audio = await input.getPrimaryAudioTrack()
    if (!video && !audio) throw new Error('This file has no video or audio')

    const videoCodec = video ? ((await video.getCodec()) ?? 'unknown') : null
    const audioCodec = audio ? ((await audio.getCodec()) ?? 'unknown') : null
    const videoOk = !video || (await video.canDecode())
    const audioOk = !audio || (await audio.canDecode())
    if (!videoOk || !audioOk) {
      const keepVideo: StreamPlan = videoOk && COPYABLE_VIDEO.includes(videoCodec ?? '') ? 'copy' : 'encode'
      return {
        status: 'convert',
        plan: { video: keepVideo, audio: audioOk && audioCodec === 'aac' ? 'copy' : 'encode' },
        reason: `unsupported ${!videoOk ? 'video' : 'audio'} codec`,
      }
    }

    const duration = await input.computeDuration()
    return {
      status: 'ready',
      details: {
        kind: video ? 'video' : 'audio',
        durationUs: toMicros(duration),
        width: video ? await video.getDisplayWidth() : null,
        height: video ? await video.getDisplayHeight() : null,
        // The first packets are enough for an estimate, and keep long files quick to import.
        fps: video ? standardRate((await video.computePacketStats(120)).averagePacketRate) : null,
        videoCodec,
        audioCodec,
      },
      thumbnail: video ? await videoThumbnail(video, duration) : null,
    }
  } finally {
    input.dispose()
  }
}
