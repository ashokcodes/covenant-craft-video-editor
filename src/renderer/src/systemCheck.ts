export interface Check {
  label: string
  ok: boolean
  detail: string
}

async function webGpu(): Promise<Check> {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' })
  if (!adapter) return { label: 'WebGPU adapter', ok: false, detail: 'Not available' }
  const { vendor, architecture, description } = adapter.info
  return { label: 'WebGPU adapter', ok: true, detail: [vendor, architecture, description].filter(Boolean).join(' / ') }
}

async function supported(label: string, query: () => Promise<{ supported?: boolean }>, codec: string): Promise<Check> {
  try {
    const ok = (await query()).supported === true
    return { label, ok, detail: ok ? `Supported (${codec})` : `Not supported (${codec})` }
  } catch (error) {
    return { label, ok: false, detail: String(error) }
  }
}

export function runSystemCheck(): Promise<Check[]> {
  const h264 = 'avc1.640028'
  const aac = 'mp4a.40.2'
  const video = { codec: h264, width: 1920, height: 1080 }
  const audio = { codec: aac, sampleRate: 48_000, numberOfChannels: 2 }
  const encode = { ...video, bitrate: 8_000_000, framerate: 30 }
  return Promise.all([
    webGpu(),
    supported('H.264 decode (1080p)', () => VideoDecoder.isConfigSupported(video), h264),
    supported('H.264 encode (1080p)', () => VideoEncoder.isConfigSupported(encode), h264),
    supported(
      'H.264 hardware encode (1080p)',
      () => VideoEncoder.isConfigSupported({ ...encode, hardwareAcceleration: 'prefer-hardware' }),
      h264,
    ),
    supported(
      'H.264 encode (4K)',
      () => VideoEncoder.isConfigSupported({ ...encode, codec: 'avc1.640033', width: 3840, height: 2160, bitrate: 35_000_000 }),
      'avc1.640033',
    ),
    supported('AAC decode', () => AudioDecoder.isConfigSupported(audio), aac),
    supported('AAC encode', () => AudioEncoder.isConfigSupported({ ...audio, bitrate: 192_000 }), aac),
  ])
}
