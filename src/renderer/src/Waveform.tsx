/** Draws the loudness of a clip behind its name, showing the effect of volume and fades. */
import { useEffect, useRef } from 'react'
import { create } from 'zustand'
import type { Waveform as Peaks } from '../../model/protocol'
import { type AudioSpan, type Clip, clipEnd, gainAt } from '../../model/sequence'
import { type MediaItem, useLibrary } from './libraryStore'
import { waveformWorker } from './mediaService'

/** Peaks by media id, once read. */
const useWaveforms = create<Record<string, Peaks>>()(() => ({}))
const reading = new Map<string, Promise<Peaks>>()

/** Reads a file's loudness once, and remembers it. */
export function peaksFor(item: MediaItem): Promise<Peaks> {
  let peaks = reading.get(item.id)
  if (!peaks) {
    peaks = waveformWorker().call('waveform', { source: item.source })
    reading.set(item.id, peaks)
    void peaks.then(
      (data) => useWaveforms.setState({ [item.id]: data }),
      (error) => console.warn(`No waveform for ${item.name}:`, error),
    )
  }
  return peaks
}

/** Only the part of the clip in view is drawn, so any zoom level stays sharp. */
export function Waveform({ clip, from, width, pixelsPerSecond }: { clip: Clip; from: number; width: number; pixelsPerSecond: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const item = useLibrary((s) => s.items.find((i) => i.id === clip.mediaId))
  const data = useWaveforms((s) => s[clip.mediaId])

  useEffect(() => {
    if (item?.status === 'ready') void peaksFor(item).catch(() => {})
  }, [item])

  useEffect(() => {
    const element = canvas.current
    if (!element || !data) return
    const context = element.getContext('2d')!
    const { height } = element
    context.clearRect(0, 0, element.width, height)
    context.fillStyle = 'rgba(255, 255, 255, 0.4)'
    const span: AudioSpan = { clip, to: clipEnd(clip) }
    const bucket = (pixel: number) => ((clip.offset / 1e6 + pixel / pixelsPerSecond) * data.perSecond) | 0
    for (let x = 0; x < element.width; x++) {
      let peak = 0
      const first = bucket(from + x)
      const last = Math.max(first + 1, bucket(from + x + 1))
      for (let i = first; i < last; i++) peak = Math.max(peak, data.peaks[i] ?? 0)
      const level = Math.min(1, peak * gainAt(span, clip.start + ((from + x + 0.5) / pixelsPerSecond) * 1e6))
      const bar = Math.max(level > 0 ? 1 : 0, level * height)
      context.fillRect(x, height - bar, 1, bar)
    }
  }, [data, clip, from, width, pixelsPerSecond])

  return <canvas ref={canvas} className="waveform" data-ready={!!data} width={width} height={32} style={{ left: from, width }} />
}
