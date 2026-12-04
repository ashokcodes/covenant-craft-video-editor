/** The conversation with the assistant, and which AI, model and effort it uses. */
import { create } from 'zustand'
import type { AiEvent, HarnessId, HarnessInfo } from '../../model/assistant'
import type { History } from '../../model/history'
import { type Sequence, sequenceEnd } from '../../model/sequence'
import { runTool, summarize } from './assistantTools'
import { useTimeline } from './timelineStore'

export interface Entry {
  id: number
  role: 'user' | 'assistant' | 'action' | 'error' | 'note'
  text: string
}

interface Choice {
  harness: HarnessId
  /** Remembered separately for each harness. */
  models: Partial<Record<HarnessId, string>>
  effort: string
}

interface AssistantState extends Choice {
  harnesses: HarnessInfo[] | null
  entries: Entry[]
  running: boolean
  status: string
  session: string | null
  load: () => Promise<void>
  choose: (change: { harness?: HarnessId; model?: string; effort?: string }) => void
  send: (prompt: string) => Promise<void>
  stop: () => void
  reset: () => void
}

const STORAGE_KEY = 'assistant.v1'
let nextId = 1

function remembered(): Choice {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (saved?.harness) return { harness: saved.harness, models: saved.models ?? {}, effort: saved.effort ?? '' }
  } catch {
    // Start afresh.
  }
  return { harness: 'claude', models: {}, effort: '' }
}

/** The harness in use and the model picked for it, falling back to its first. */
export function selection(state: Pick<AssistantState, 'harnesses' | 'harness' | 'models'>) {
  const harness = state.harnesses?.find((h) => h.id === state.harness)
  const model = state.models[state.harness] ?? harness?.models[0]?.id ?? ''
  const efforts = (harness?.models.find((m) => m.id === model) ?? harness?.models[0])?.efforts ?? []
  return { harness, model, efforts }
}

export const useAssistant = create<AssistantState>()((set, get) => {
  const add = (role: Entry['role'], text: string) => set({ entries: [...get().entries, { id: nextId++, role, text }] })

  /** Streams reply text into the last assistant entry. */
  const receive = (event: AiEvent) => {
    if (!get().running) return
    if (event.type === 'status') return set({ status: event.text })
    const entries = get().entries
    const last = entries.at(-1)
    if (event.type === 'text' && last?.role === 'assistant') {
      set({ entries: [...entries.slice(0, -1), { ...last, text: last.text + event.text }] })
    } else if (event.type === 'text') add('assistant', event.text)
    else if (last?.role === 'assistant') add('assistant', '')
  }

  /** Every state the assistant's edits produced during the current request. */
  let produced = new Set<Sequence>()

  window.api.onAiEvent(receive)
  window.api.onAiTool(async (id, name, args) => {
    try {
      if (!get().running) throw new Error('The request was stopped')
      const reply = await runTool(name, args)
      produced.add(useTimeline.getState().history.present)
      add('action', summarize(name, args))
      window.api.aiToolResult(id, reply)
    } catch (error) {
      const message = (error as Error).message
      add('action', `${summarize(name, args)}: ${message}`)
      window.api.aiToolResult(id, { content: [{ type: 'text', text: message }], isError: true })
    }
  })

  /** Makes everything a request changed into a single step of undo. */
  const collapse = (before: History<Sequence>) => {
    const history = useTimeline.getState().history
    if (history.present === before.present || !produced.has(history.present)) return
    // Leave history alone if the user edited or undid something while it ran.
    const added = history.past.slice(history.past.indexOf(before.present) + 1)
    if (!history.past.includes(before.present) || !added.every((s) => produced.has(s))) return
    useTimeline.setState({ history: { past: [...before.past, before.present], present: history.present, future: [] } })
  }

  return {
    ...remembered(),
    harnesses: null,
    entries: [],
    running: false,
    status: '',
    session: null,

    async load() {
      set({ harnesses: null })
      const harnesses = await window.api.aiHarnesses()
      set({ harnesses })
      if (!harnesses.find((h) => h.id === get().harness)?.available) {
        const usable = harnesses.find((h) => h.available)
        if (usable) set({ harness: usable.id, session: null })
      }
    },

    choose({ harness, model, effort }) {
      if (get().running) return
      // A conversation can't be carried from one harness to another.
      if (harness && harness !== get().harness) set({ harness, session: null })
      if (model !== undefined) set({ models: { ...get().models, [get().harness]: model } })
      if (effort !== undefined) set({ effort })
      const { efforts } = selection(get())
      if (get().effort && !efforts.includes(get().effort)) set({ effort: '' })
      const { harness: chosen, models } = get()
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ harness: chosen, models, effort: get().effort }))
      } catch {
        // Only a convenience.
      }
    },

    async send(prompt) {
      const { harness, model, efforts } = selection(get())
      if (get().running || !prompt.trim() || !harness?.available) return
      useTimeline.getState().commitDraft()
      add('user', prompt.trim())
      set({ running: true, status: `Asking ${harness.name}…` })
      const { history, playheadUs, selection: selected } = useTimeline.getState()
      produced = new Set()
      const context =
        `[Editor state: timeline ${(sequenceEnd(history.present) / 1e6).toFixed(2)} s, playhead ${(playheadUs / 1e6).toFixed(2)} s, ` +
        `selected clip ids: ${selected.join(', ') || 'none'}]`
      const session = get().session
      try {
        const outcome = await window.api.aiRun({
          harness: harness.id,
          model,
          effort: efforts.includes(get().effort) ? get().effort : '',
          prompt: `${context}\n\n${prompt.trim()}`,
          session,
        })
        if (!get().running) return
        // Empty replies are only the space reserved for text that never came.
        set({ session: outcome.session, entries: get().entries.filter((e) => e.text) })
        if (outcome.error) add(outcome.error === 'Stopped' ? 'note' : 'error', outcome.error)
        else if (outcome.model) add('note', `Answered by ${outcome.model}`)
      } catch (error) {
        add('error', (error as Error).message)
      } finally {
        collapse(history)
        set({ running: false, status: '' })
      }
    },

    stop() {
      void window.api.aiStop()
    },

    reset() {
      if (get().running) void window.api.aiStop()
      set({ entries: [], session: null, running: false, status: '' })
    },
  }
})

// Starting or opening a project replaces the history, and starts a new conversation.
useTimeline.subscribe(({ history }, previous) => {
  if (history.present !== previous.history.present && !history.past.length && !history.future.length) useAssistant.getState().reset()
})
