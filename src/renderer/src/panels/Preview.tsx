import { useLayoutEffect, useRef } from 'react'
import { formatTime } from '../../../model/time'
import { useEditor } from '../editorStore'
import { MaskOutline } from './MaskOutline'

function Screen({ canvas }: { canvas: React.RefObject<HTMLCanvasElement | null> }) {
  const item = useEditor((s) => s.item)
  const mode = useEditor((s) => s.mode)
  const info = useEditor((s) => s.info)
  if (mode === 'sequence') return info ? <canvas ref={canvas} /> : <p className="hint">Drag media onto the timeline.</p>
  if (!item) return <p className="hint">Nothing to preview.</p>
  if (item.imageUrl) return <img src={item.imageUrl} alt={item.name} />
  if (item.details?.kind === 'audio') return <p className="hint">♪ {item.name}</p>
  return <canvas ref={canvas} />
}

export function Preview() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const info = useEditor((s) => s.info)
  const index = useEditor((s) => s.index)
  const shown = useEditor((s) => s.shown)
  const positionUs = useEditor((s) => s.positionUs)
  const speed = useEditor((s) => s.speed)
  const mode = useEditor((s) => s.mode)
  const name = useEditor((s) => s.item?.name)
  const { showFrame, seek, step, play, togglePlay } = useEditor.getState()
  const hasVideo = info?.hasVideo ?? false

  // Also redraws when the panel is closed and reopened.
  useLayoutEffect(() => {
    const element = canvas.current
    // A closed bitmap reports zero size and can't be drawn.
    if (!element || !shown || shown.bitmap.width === 0) return
    if (element.width !== shown.bitmap.width || element.height !== shown.bitmap.height) {
      element.width = shown.bitmap.width
      element.height = shown.bitmap.height
    }
    element.getContext('2d')!.drawImage(shown.bitmap, 0, 0)
  }, [shown])

  return (
    <div className="panel preview">
      <div className="screen">
        <Screen canvas={canvas} />
        <MaskOutline canvas={canvas} />
        {(mode === 'sequence' || name) && <span className="showing">{mode === 'sequence' ? 'Timeline' : `Source: ${name}`}</span>}
      </div>
      <input
        type="range"
        aria-label={hasVideo ? 'Frame' : 'Position'}
        min={0}
        max={info ? (hasVideo ? info.frameCount - 1 : Math.round(info.durationUs / 1000)) : 0}
        value={hasVideo ? index : Math.round(positionUs / 1000)}
        disabled={!info}
        onChange={(event) => {
          const value = Number(event.target.value)
          if (hasVideo) void showFrame(value)
          else seek(value * 1000)
        }}
      />
      <div className="transport">
        <button onClick={() => step(-10)} disabled={!hasVideo}>
          −10
        </button>
        <button onClick={() => step(-1)} disabled={!hasVideo}>
          ◀ Frame
        </button>
        <button onClick={() => play(-1)} disabled={!info} title="Play backwards (J)">
          ◀◀
        </button>
        <button className="play" onClick={togglePlay} disabled={!info} title="Play or pause (Space)">
          {speed === 0 ? '▶ Play' : '❚❚ Pause'}
        </button>
        <button onClick={() => step(1)} disabled={!hasVideo}>
          Frame ▶
        </button>
        <button onClick={() => step(10)} disabled={!hasVideo}>
          +10
        </button>
        <span className="timecode">
          {speed !== 0 && speed !== 1 && `${speed}× · `}
          {formatTime(positionUs)} / {formatTime(info?.durationUs ?? 0)}
          {hasVideo && shown && ` · frame ${shown.index + 1} of ${info!.frameCount}`}
        </span>
      </div>
    </div>
  )
}
