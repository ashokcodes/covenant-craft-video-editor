import { useEffect, useRef, useState } from 'react'
import type { HarnessId } from '../../../model/assistant'
import { selection, useAssistant } from '../assistantStore'
import { Markdown } from '../Markdown'

const OTHER = '\u0000other'

export function Assistant() {
  const state = useAssistant()
  const { harnesses, entries, running, status, effort, load, choose, send, stop, reset } = state
  const { harness, model, efforts } = selection(state)
  const [draft, setDraft] = useState('')
  const [typing, setTyping] = useState(false)
  const log = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (useAssistant.getState().harnesses === null) void load()
  }, [load])

  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight })
  }, [entries, status])

  const listed = harness?.models.some((m) => m.id === model) ?? false
  const custom = typing || (!!harness && !listed && model !== '')
  const submit = () => {
    if (running || !draft.trim() || !harness?.available) return
    void send(draft)
    setDraft('')
  }

  if (!harnesses) return <div className="panel hint">Looking for AI tools…</div>
  return (
    <div className="assistant">
      <div className="choices">
        <label>
          <span>AI</span>
          <select aria-label="AI" value={state.harness} disabled={running} onChange={(e) => (setTyping(false), choose({ harness: e.target.value as HarnessId }))}>
            {harnesses.map((h) => (
              <option key={h.id} value={h.id} disabled={!h.available}>
                {h.name}
                {h.available ? '' : ' (not available)'}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Model</span>
          <select
            aria-label="Model"
            value={custom ? OTHER : model}
            disabled={running}
            onChange={(e) => {
              setTyping(e.target.value === OTHER)
              if (e.target.value !== OTHER) choose({ model: e.target.value })
            }}
          >
            {harness?.models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
            {harness?.customModels && <option value={OTHER}>Another model…</option>}
          </select>
        </label>
        {custom && (
          <label>
            <span>Name</span>
            <input
              aria-label="Model name"
              placeholder={state.harness === 'opencode' ? 'provider/model' : 'model id'}
              value={listed ? '' : model}
              disabled={running}
              onChange={(e) => choose({ model: e.target.value.trim() })}
            />
          </label>
        )}
        <label>
          <span>Effort</span>
          <select aria-label="Effort" value={efforts.includes(effort) ? effort : ''} disabled={running || !efforts.length} onChange={(e) => choose({ effort: e.target.value })}>
            <option value="">{efforts.length ? 'Default' : 'Not adjustable'}</option>
            {efforts.map((level) => (
              <option key={level} value={level}>
                {level}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="log" ref={log} aria-live="polite">
        {entries.length === 0 && (
          <div className="hint">
            <p>Ask for edits in plain words, for example “cut out the silent pauses” or “add a title saying Holiday at the start and fade it in”.</p>
            {harness?.available ? (
              <p>
                Your request, file names, timeline details and any frames the assistant looks at are sent to {harness.sendsTo}. Your media files are not uploaded.
              </p>
            ) : (
              <p>{harness?.detail}</p>
            )}
            <p>One Ctrl+Z undoes everything a request changed.</p>
          </div>
        )}
        {entries
          .filter((e) => e.text)
          .map((e) =>
            e.role === 'assistant' ? (
              <div key={e.id} className="entry assistant-reply">
                <Markdown text={e.text} />
              </div>
            ) : (
              <p key={e.id} className={`entry ${e.role}`}>
                {e.text}
              </p>
            ),
          )}
        {running && <p className="note working">{status || 'Working…'}</p>}
      </div>

      <textarea
        aria-label="Message to the assistant"
        rows={3}
        placeholder="What should change? (Enter to send)"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
          e.preventDefault()
          submit()
        }}
      />
      <div className="buttons">
        <button onClick={reset} disabled={!entries.length}>
          New chat
        </button>
        <button onClick={() => void load()} disabled={running} title="Look for AI tools and models again">
          Refresh
        </button>
        {running ? (
          <button className="primary" onClick={stop}>
            Stop
          </button>
        ) : (
          <button className="primary" onClick={submit} disabled={!draft.trim() || !harness?.available}>
            Send
          </button>
        )}
      </div>
    </div>
  )
}
