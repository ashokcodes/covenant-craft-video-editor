/**
 * Real-time playback. The audio clock is the master: video frames are shown when the sound for
 * that moment reaches the speakers, and are dropped if decoding falls behind.
 */
import type { Frame, MediaInfo } from '../../model/protocol'
import type { MediaClient } from './mediaClient'

const VIDEO_QUEUE = 8
const AUDIO_AHEAD_SECONDS = 1
/** Faster than this, sound is muted. */
const MAX_AUDIBLE_SPEED = 2
/** How far video may trail the clock before decoding skips ahead. */
const RESYNC_SECONDS = 1

export interface PlayerEvents {
  /** The receiver owns the bitmap. */
  onFrame: (frame: Frame) => void
  /** Current file time. */
  onPosition: (micros: number) => void
  onEnd: () => void
  onError: (error: Error) => void
}

type StreamType = 'streamStart' | 'sequenceStream'

interface Session {
  type: StreamType
  /** Separate streams, so video can skip ahead without interrupting sound. */
  videoStream: number
  audioStream: number
  resyncing: boolean
  /** Positive plays forwards, negative backwards. */
  speed: number
  fromSeconds: number
  endSeconds: number
  startSeconds: number
  /** Context time at which `fromSeconds` is scheduled; null while buffering. */
  startedAt: number | null
  frames: Frame[]
  videoDone: boolean
  pullingVideo: boolean
  audioDone: boolean
  pullingAudio: boolean
  audioUntil: number
  sources: Set<AudioBufferSourceNode>
  lastFrameSeconds: number
}

export class Player {
  private context: AudioContext | null = null
  private output: GainNode | null = null
  private session: Session | null = null
  private token = 0
  private animation = 0
  private timer = 0
  dropped = 0

  constructor(
    private client: MediaClient,
    private events: PlayerEvents,
  ) {}

  /** The audio graph, created at the file's own sample rate to avoid resampling between chunks. */
  audioGraph(sampleRate: number): { context: AudioContext; output: GainNode } {
    if (!this.context || this.context.sampleRate !== sampleRate) {
      void this.context?.close()
      this.context = new AudioContext({ sampleRate, latencyHint: 'interactive' })
      this.output = this.context.createGain()
      this.output.connect(this.context.destination)
    }
    return { context: this.context, output: this.output! }
  }

  /** Delay between scheduling a sound and hearing it. */
  get latency(): number {
    return this.context ? this.context.outputLatency || this.context.baseLatency : 0
  }

  /** Plays the open file, or with `type` 'sequenceStream', the timeline. */
  async play(info: MediaInfo, fromUs: number, speed: number, type: StreamType = 'streamStart'): Promise<void> {
    this.stop()
    const token = this.token
    try {
      const { context } = this.audioGraph(info.audioSampleRate ?? 48_000)
      await context.resume()
      const params = { fromUs, reverse: speed < 0 }
      const [videoStream, audioStream] = await Promise.all([this.client.call(type, params), this.client.call(type, params)])
      if (token !== this.token) return this.release(videoStream, audioStream)
      const session: Session = {
        type,
        videoStream,
        audioStream,
        resyncing: false,
        speed,
        fromSeconds: fromUs / 1e6,
        startSeconds: info.startUs / 1e6,
        endSeconds: (info.startUs + info.durationUs) / 1e6,
        startedAt: null,
        frames: [],
        videoDone: !info.hasVideo,
        pullingVideo: false,
        audioDone: !info.audioDecodable || speed < 0 || speed > MAX_AUDIBLE_SPEED,
        pullingAudio: false,
        audioUntil: fromUs / 1e6,
        sources: new Set(),
        lastFrameSeconds: fromUs / 1e6,
      }
      this.session = session

      // Buffer a little before starting the clock, so playback doesn't begin by dropping frames.
      const early: (() => void)[] = []
      const bufferAudio = async () => {
        while (this.session === session && !session.audioDone && session.audioUntil < session.fromSeconds + 0.25) {
          const schedule = await this.pullAudio(session)
          if (schedule) early.push(schedule)
        }
      }
      const bufferVideo = async () => {
        while (this.session === session && !session.videoDone && session.frames.length < 4) await this.pullVideo(session)
      }
      await Promise.all([bufferVideo(), bufferAudio()])
      if (this.session !== session) return
      session.startedAt = context.currentTime + 0.1
      for (const schedule of early) schedule()
      void this.fillVideo(session)
      void this.fillAudio(session)

      const frame = () => {
        this.tick(session)
        if (this.session === session) this.animation = requestAnimationFrame(frame)
      }
      this.animation = requestAnimationFrame(frame)
      this.timer = window.setInterval(() => void this.fillAudio(session), 50)
    } catch (error) {
      if (token !== this.token) return
      this.stop()
      this.events.onError(error as Error)
    }
  }

  stop(): void {
    this.token++
    const session = this.session
    if (!session) return
    this.session = null
    cancelAnimationFrame(this.animation)
    clearInterval(this.timer)
    for (const source of session.sources) source.stop()
    for (const frame of session.frames) frame.bitmap.close()
    session.frames = []
    this.release(session.videoStream, session.audioStream)
  }

  private release(...streams: number[]): void {
    for (const stream of streams) if (stream >= 0) void this.client.call('streamStop', { stream }).catch(() => {})
  }

  /** File time of what is being heard right now. */
  private now(session: Session): number {
    if (session.startedAt === null) return session.fromSeconds
    const elapsed = Math.max(0, this.context!.currentTime - this.latency - session.startedAt)
    return session.fromSeconds + elapsed * session.speed
  }

  private tick(session: Session): void {
    const time = this.now(session)
    const forwards = session.speed > 0
    const due = (frame: Frame) => (forwards ? frame.timestampUs / 1e6 <= time + 0.002 : frame.timestampUs / 1e6 >= time - 0.002)

    let show: Frame | null = null
    while (session.frames.length && due(session.frames[0])) {
      if (show) {
        show.bitmap.close()
        this.dropped++
      }
      show = session.frames.shift()!
    }
    if (show) {
      session.lastFrameSeconds = show.timestampUs / 1e6
      this.events.onFrame(show)
    }
    this.events.onPosition(Math.round(Math.min(session.endSeconds, Math.max(session.startSeconds, time)) * 1e6))

    const finished = forwards ? time >= session.endSeconds : time <= session.startSeconds && session.videoDone && !session.frames.length
    if (finished) {
      this.stop()
      this.events.onEnd()
      return
    }
    const behind = forwards && !session.videoDone && !session.frames.length && time - session.lastFrameSeconds > RESYNC_SECONDS
    if (behind && !session.resyncing) void this.resync(session, time)
    else void this.fillVideo(session)
  }

  /** Restarts video decoding at the clock position when it can't keep up. */
  private async resync(session: Session, time: number): Promise<void> {
    session.resyncing = true
    session.lastFrameSeconds = time
    const old = session.videoStream
    session.videoStream = -1
    session.pullingVideo = false
    this.release(old)
    try {
      const stream = await this.client.call(session.type, { fromUs: Math.round((time + 0.25) * 1e6), reverse: false })
      if (this.session !== session) return this.release(stream)
      session.videoStream = stream
    } catch (error) {
      this.fail(session, error)
    }
  }

  private async pullVideo(session: Session): Promise<void> {
    const stream = session.videoStream
    if (stream < 0 || session.videoDone || session.pullingVideo) return
    session.pullingVideo = true
    try {
      const frame = await this.client.call('streamVideo', { stream })
      // Results from a stream that has since been replaced are discarded.
      if (this.session !== session || stream !== session.videoStream) return frame?.bitmap.close()
      if (!frame) session.videoDone = true
      else {
        session.frames.push(frame)
        session.resyncing = false
      }
    } finally {
      if (stream === session.videoStream) session.pullingVideo = false
    }
  }

  private async fillVideo(session: Session): Promise<void> {
    try {
      while (
        this.session === session &&
        session.videoStream >= 0 &&
        !session.videoDone &&
        !session.pullingVideo &&
        session.frames.length < VIDEO_QUEUE
      ) {
        await this.pullVideo(session)
      }
    } catch (error) {
      this.fail(session, error)
    }
  }

  /** Decodes one chunk of audio and returns a function that schedules it. */
  private async pullAudio(session: Session): Promise<(() => void) | undefined> {
    if (session.audioDone || session.pullingAudio) return
    session.pullingAudio = true
    try {
      const chunk = await this.client.call('streamAudio', { stream: session.audioStream })
      if (this.session !== session) return
      if (!chunk) {
        session.audioDone = true
        return
      }
      const length = chunk.channels[0].length
      const start = chunk.timestampUs / 1e6
      session.audioUntil = start + length / chunk.sampleRate
      return () => {
        if (this.session !== session || length === 0) return
        const context = this.context!
        const buffer = context.createBuffer(chunk.channels.length, length, chunk.sampleRate)
        chunk.channels.forEach((data, channel) => buffer.copyToChannel(data, channel))
        const when = session.startedAt! + (start - session.fromSeconds) / session.speed
        // Skip whatever part of the chunk belongs to the past, or to before the starting point.
        const earliest = Math.max(context.currentTime, session.startedAt!)
        const offset = Math.max(0, (earliest - when) * session.speed)
        if (offset >= buffer.duration) return
        const source = context.createBufferSource()
        source.buffer = buffer
        source.playbackRate.value = session.speed
        source.connect(this.output!)
        source.onended = () => session.sources.delete(source)
        session.sources.add(source)
        source.start(Math.max(when, earliest), offset)
      }
    } finally {
      session.pullingAudio = false
    }
  }

  private async fillAudio(session: Session): Promise<void> {
    try {
      while (
        this.session === session &&
        !session.audioDone &&
        !session.pullingAudio &&
        session.audioUntil < this.now(session) + AUDIO_AHEAD_SECONDS * Math.abs(session.speed)
      ) {
        ;(await this.pullAudio(session))?.()
      }
    } catch (error) {
      this.fail(session, error)
    }
  }

  private fail(session: Session, error: unknown): void {
    if (this.session !== session) return
    this.stop()
    this.events.onError(error as Error)
  }
}
