/** Loudness peaks for drawing waveforms. */
import { AudioSampleSink } from 'mediabunny'
import type { Source, Waveform } from '../model/protocol'
import { createInput } from './input'

const PER_SECOND = 50

export async function waveform(source: Source): Promise<Waveform> {
  const input = createInput(source)
  try {
    const video = await input.getPrimaryVideoTrack()
    const audio = await input.getPrimaryAudioTrack()
    if (!audio) throw new Error('There is no sound in this file')
    // The same origin that playback uses.
    const start = Math.max(0, await (video ?? audio).getFirstTimestamp())
    const length = Math.max(1, Math.ceil(((await audio.computeDuration()) - start) * PER_SECOND))
    const peaks = new Float32Array(length)
    for await (const sample of new AudioSampleSink(audio).samples()) {
      try {
        for (let planeIndex = 0; planeIndex < sample.numberOfChannels; planeIndex++) {
          const options = { planeIndex, format: 'f32-planar' as const }
          const data = new Float32Array(sample.allocationSize(options) / Float32Array.BYTES_PER_ELEMENT)
          sample.copyTo(data, options)
          for (let i = 0; i < data.length; i++) {
            const bucket = Math.floor((sample.timestamp - start + i / sample.sampleRate) * PER_SECOND)
            const level = Math.abs(data[i])
            if (bucket >= 0 && bucket < length && level > peaks[bucket]) peaks[bucket] = level
          }
        }
      } finally {
        sample.close()
      }
    }
    return { peaks, perSecond: PER_SECOND }
  } finally {
    input.dispose()
  }
}
