/** Messages exchanged between the UI and the media worker. */
import type { MediaKind, ProbeResult } from './media'
import type { Sequence } from './sequence'

/** A file chosen by the user, or the URL of a converted copy. */
export type Source = Blob | string

export interface MediaInfo {
  hasVideo: boolean
  /** Zero for audio-only files, as is everything else about the picture. */
  width: number
  height: number
  frameCount: number
  /** File timestamp where playback begins. */
  startUs: number
  durationUs: number
  videoCodec: string | null
  audioCodec: string | null
  audioDecodable: boolean
  audioSampleRate: number | null
}

export interface Frame {
  index: number
  /** Timestamp as stored in the file. */
  timestampUs: number
  bitmap: ImageBitmap
}

export interface AudioChunk {
  timestampUs: number
  sampleRate: number
  channels: Float32Array<ArrayBuffer>[]
}

export interface Waveform {
  /** Loudest absolute sample value in each slice of the file. */
  peaks: Float32Array<ArrayBuffer>
  perSecond: number
}

export interface ExportResult {
  bytes: number
  videoFrames: number
  hasAudio: boolean
  /** The sound is uncompressed, and still has to be encoded as AAC. */
  encodeAudioLater: boolean
  /** Whether a hardware encoder was asked for and is available. */
  hardware: boolean
  elapsedMs: number
}

export interface Requests {
  probe: { params: { source: Source; name: string }; result: ProbeResult }
  /** Opens a video or audio file for preview, playback and export. */
  open: { params: { source: Source }; result: MediaInfo }
  frame: { params: { index: number }; result: Frame }
  /** Starts sequential decoding from a position, for playback. */
  streamStart: { params: { fromUs: number; reverse: boolean }; result: number }
  /** The next video frame in playback order, or null when there are no more. */
  streamVideo: { params: { stream: number }; result: Frame | null }
  streamAudio: { params: { stream: number }; result: AudioChunk | null }
  streamStop: { params: { stream: number }; result: null }
  /** Replaces the timeline that the sequence requests below work on. */
  setSequence: { params: { sequence: Sequence; media: { id: string; kind: MediaKind; source: Source }[] }; result: null }
  sequenceFrame: { params: { index: number }; result: Frame }
  sequenceStream: { params: { fromUs: number; reverse: boolean }; result: number }
  waveform: { params: { source: Source }; result: Waveform }
  /** Renders the timeline given by setSequence. The file arrives as chunk messages. */
  export: { params: { width: number; height: number }; result: ExportResult }
}

export type Request = {
  [K in keyof Requests]: { id: number; type: K; params: Requests[K]['params'] }
}[keyof Requests]

/** Confirms that a chunk of an exported file has been stored. */
export interface Ack {
  ack: number
  error?: string
}

export type Response =
  | { id: number; chunk: number; data: Uint8Array<ArrayBuffer>; position: number }
  | { id: number; ok: true; result: Requests[keyof Requests]['result'] }
  | { id: number; ok: false; error: string }
  | { id: number; progress: number }
