import { allClips } from '../../../model/sequence'
import { formatTime } from '../../../model/time'
import { useEditor } from '../editorStore'
import { useLibrary } from '../libraryStore'
import { useTimeline } from '../timelineStore'
import { ClipControls } from './ClipInspector'

type Row = [string, string | null | false | undefined]

function Table({ rows }: { rows: Row[] }) {
  return (
    <div className="panel">
      <table>
        <tbody>
          {rows
            .filter(([, value]) => value)
            .map(([label, value]) => (
              <tr key={label}>
                <th scope="row">{label}</th>
                <td>{value}</td>
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  )
}

function SequenceInspector() {
  const sequence = useTimeline((s) => s.draft ?? s.history.present)
  const selection = useTimeline((s) => s.selection)
  const items = useLibrary((s) => s.items)
  const clips = allClips(sequence).filter((c) => selection.includes(c.id))
  const clip = clips[0]
  return (
    <div className="inspector">
      <Table
        rows={[
          ['Timeline', `${sequence.width} × ${sequence.height}`],
          ['Frame rate', `${+sequence.fps.toFixed(3)} fps`],
          ['Selected', clips.length > 1 && `${clips.length} clips`],
          ['Clip', clip && (clip.title ? 'Title' : items.find((i) => i.id === clip.mediaId)?.name)],
          ['Starts at', clip && formatTime(clip.start)],
          ['Length', clip && formatTime(clip.duration)],
          ['Source in', clip && clip.sourceDuration !== null && formatTime(clip.offset)],
        ]}
      />
      <ClipControls sequence={sequence} selection={selection} />
    </div>
  )
}

export function Inspector() {
  const item = useEditor((s) => s.item)
  const info = useEditor((s) => s.info)
  const details = item?.details
  const mode = useEditor((s) => s.mode)
  if (mode === 'sequence') return <SequenceInspector />
  if (!item || !details) {
    return (
      <div className="panel">
        <p className="hint">Nothing selected.</p>
      </div>
    )
  }
  const rows: Row[] = [
    ['Name', item.name],
    ['Type', details.kind],
    ['Size', details.width !== null && `${details.width} × ${details.height}`],
    ['Duration', details.kind !== 'image' && formatTime(details.durationUs)],
    ['Frames', !!info?.hasVideo && String(info.frameCount)],
    ['Frame rate', !!info?.hasVideo && `${(info.frameCount / (info.durationUs / 1_000_000)).toFixed(2)} fps (average)`],
    ['Video', details.videoCodec],
    ['Audio', details.audioCodec],
    ['Source', item.converted && 'Converted copy'],
  ]
  return <Table rows={rows} />
}
