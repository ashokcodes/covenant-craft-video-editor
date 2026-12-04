/** What every AI harness has to provide. */
import type { AiEvent, AiOutcome, AiRequest, HarnessInfo } from '../../model/assistant'
import type { McpServer } from './mcp'

export interface RunContext {
  /** An empty folder to run in, so no project files or instructions are picked up. */
  cwd: string
  system: string
  mcp: McpServer
  signal: AbortSignal
  emit: (event: AiEvent) => void
}

export interface Harness {
  info: (cwd: string) => Promise<HarnessInfo>
  run: (request: AiRequest, context: RunContext) => Promise<AiOutcome>
}
