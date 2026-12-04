/** What the page and the main process say to each other about the AI assistant. */

export type HarnessId = 'claude' | 'opencode'

export interface AiModel {
  /** Passed to the harness. Empty means whatever the harness is set to use. */
  id: string
  label: string
  /** Effort levels this model accepts. */
  efforts: string[]
}

export interface HarnessInfo {
  id: HarnessId
  name: string
  available: boolean
  /** Version, or why it can't be used. */
  detail: string
  /** Where requests go, shown before anything is sent. */
  sendsTo: string
  models: AiModel[]
  /** Whether a model name not in the list may be typed in. */
  customModels: boolean
}

export interface AiRequest {
  harness: HarnessId
  model: string
  effort: string
  prompt: string
  /** Continues an earlier conversation with the same harness. */
  session: string | null
}

export type AiEvent =
  | { type: 'text'; text: string }
  /** Starts a new paragraph of reply. */
  | { type: 'break' }
  | { type: 'status'; text: string }

export interface AiOutcome {
  session: string | null
  /** The model that answered, if the harness says. */
  model?: string
  error?: string
}

export type ToolContent = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }

export interface ToolReply {
  content: ToolContent[]
  isError?: boolean
}
