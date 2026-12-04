import { allClips } from '../../../model/sequence'
import { formatTime } from '../../../model/time'
import { useEditor } from '../editorStore'
import { openFileDialog } from '../fileDialog'
import { type MediaItem, useLibrary } from '../libraryStore'
import { useTimeline } from '../timelineStore'
import { MEDIA_DRAG_TYPE } from './Timeline'

function describe(item: MediaItem): string {
  if (item.status === 'reading') return 'Reading…'
  if (item.status === 'waiting') return 'Waiting to convert…'
  if (item.status === 'converting') return `Converting… ${Math.round(item.progress * 100)}%`
  if (item.status === 'error') return item.error ?? 'Failed'
  const details = item.details!
  const length = details.kind === 'image' ? 'Image' : formatTime(details.durationUs)
  return item.converted ? `${length} · converted` : length
}

export function MediaBin() {
  const items = useLibrary((s) => s.items)
  const selectedId = useLibrary((s) => s.selectedId)
  const select = useLibrary((s) => s.select)
  const remove = useLibrary((s) => s.remove)
  const busy = useEditor((s) => s.busy)
  const append = useTimeline((s) => s.append)
  const sequence = useTimeline((s) => s.history.present)
  const used = new Set(allClips(sequence).map((clip) => clip.mediaId))

  return (
    <div className="panel">
      <button onClick={openFileDialog}>Import media…</button>
      {items.length === 0 && <p className="hint">Drag video, audio or image files here.</p>}
      <ul className="bin">
        {items.map((item) => (
          <li
            key={item.id}
            className={`${item.status} ${item.id === selectedId ? 'selected' : ''}`}
            draggable={item.status === 'ready'}
            onDragStart={(event) => {
              event.dataTransfer.setData(MEDIA_DRAG_TYPE, item.id)
              event.dataTransfer.effectAllowed = 'copy'
            }}
          >
            <button
              className="item"
              title={item.path || item.name}
              aria-pressed={item.id === selectedId}
              onClick={() => select(item.id)}
              onDoubleClick={() => append(item)}
              onKeyDown={(event) => event.key === 'Delete' && remove(item.id)}
            >
              {item.thumbnailUrl ? (
                <img src={item.thumbnailUrl} alt="" draggable={false} />
              ) : (
                <span className="placeholder">{item.details?.kind === 'audio' ? '♪' : item.status === 'error' ? '!' : '…'}</span>
              )}
              <span className="text">
                <span className="name">{item.name}</span>
                <small>{describe(item)}</small>
                {item.status === 'converting' && <progress value={item.progress} />}
              </span>
            </button>
            {item.status === 'ready' && (
              <button
                className="add"
                aria-label={`Add ${item.name} to the timeline`}
                title="Add to the end of the timeline (or drag it there)"
                onClick={() => append(item)}
              >
                ＋
              </button>
            )}
            <button
              className="remove"
              aria-label={`Remove ${item.name}`}
              title={used.has(item.id) ? 'Used on the timeline' : 'Remove from bin (the original file is kept)'}
              disabled={used.has(item.id) || (busy && item.id === selectedId)}
              onClick={() => remove(item.id)}
            >
              ✕
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
