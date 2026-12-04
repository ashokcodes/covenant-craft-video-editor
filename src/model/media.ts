export type MediaKind = 'video' | 'audio' | 'image'

/** What to do with a stream when a file has to be converted. */
export type StreamPlan = 'copy' | 'encode'

export interface ConversionPlan {
  video: StreamPlan
  audio: StreamPlan
}

export interface MediaDetails {
  kind: MediaKind
  /** Zero for still images. */
  durationUs: number
  width: number | null
  height: number | null
  /** Average frame rate, for video. */
  fps: number | null
  videoCodec: string | null
  audioCodec: string | null
}

export type ProbeResult =
  | { status: 'ready'; details: MediaDetails; thumbnail: Blob | null }
  | { status: 'convert'; plan: ConversionPlan; reason: string }

const IMAGE_EXTENSIONS = /\.(png|jpe?g|webp|gif|bmp|avif)$/i

export const isImageName = (name: string): boolean => IMAGE_EXTENSIONS.test(name)

/** Extensions offered by the file dialog. */
export const ACCEPTED_FILES =
  'video/*,audio/*,image/*,.mkv,.avi,.wmv,.flv,.mts,.m2ts,.ts,.mxf,.vob,.mpg,.mpeg,.3gp,.wma,.amr,.ac3,.dts,.aiff'
