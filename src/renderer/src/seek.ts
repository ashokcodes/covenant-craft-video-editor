import { allClips, clipEnd, frameIndex, sequenceEnd } from '../../model/sequence'
import { useEditor } from './editorStore'
import { useTimeline } from './timelineStore'

/** Moves the playhead, switching the preview to the timeline if necessary. */
export function seekTimeline(timeUs: number): void {
  const sequence = useTimeline.getState().history.present
  const time = Math.min(sequenceEnd(sequence), Math.max(0, timeUs))
  const editor = useEditor.getState()
  if (editor.mode !== 'sequence' || !editor.info) {
    useTimeline.setState({ playheadUs: time })
    editor.showSequence(time)
  } else {
    void editor.showFrame(Math.min(editor.info.frameCount - 1, frameIndex(sequence, time)))
  }
}

/** Jumps to the previous or next place where a clip starts or ends. */
export function jumpToEdit(direction: 1 | -1): void {
  const { history, playheadUs } = useTimeline.getState()
  const points = [...new Set([0, ...allClips(history.present).flatMap((c) => [c.start, clipEnd(c)])])].sort((a, b) => a - b)
  const target =
    direction > 0 ? points.find((p) => p > playheadUs + 1000) : points.reverse().find((p) => p < playheadUs - 1000)
  if (target !== undefined) seekTimeline(target)
}
