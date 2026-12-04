/**
 * Claude Code, run without its own tools: the model can only reach the editor. It uses
 * whatever sign-in Claude Code already has.
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AiModel, HarnessInfo } from '../../model/assistant'
import type { Harness } from './harness'
import { findProgram, output, runJsonLines } from './process'

const SERVER = 'editor'
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']

const MODELS: AiModel[] = [
  { id: '', label: 'Claude Code default', efforts: EFFORTS },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', efforts: EFFORTS },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', efforts: EFFORTS },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', efforts: EFFORTS },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2', efforts: EFFORTS },
]

const program = () => findProgram('claude.exe', [join(homedir(), '.local', 'bin', 'claude.exe')])

export const claude: Harness = {
  async info(cwd) {
    const base: HarnessInfo = {
      id: 'claude',
      name: 'Claude Code',
      available: false,
      detail: 'Claude Code was not found. Install it and sign in, then restart the editor.',
      sendsTo: 'Anthropic, through your Claude Code sign-in (it counts against your plan or API usage)',
      models: MODELS,
      customModels: true,
    }
    const path = program()
    if (!path) return base
    try {
      return { ...base, available: true, detail: (await output(path, ['--version'], cwd)).trim() }
    } catch (error) {
      return { ...base, detail: (error as Error).message }
    }
  },

  async run({ model, effort, prompt, session }, { cwd, system, mcp, signal, emit }) {
    const config = {
      mcpServers: { [SERVER]: { type: 'http', url: mcp.url, headers: { Authorization: 'Bearer ${VE_MCP_TOKEN}' } } },
    }
    const args = [
      '--print',
      '--output-format', 'stream-json',
      '--verbose',
      '--include-partial-messages',
      // No built-in tools, no other servers, no user settings or hooks: only the editor.
      '--tools', '',
      '--strict-mcp-config',
      '--mcp-config', JSON.stringify(config),
      '--allowedTools', `mcp__${SERVER}`,
      '--permission-mode', 'dontAsk',
      '--setting-sources', '',
      '--disable-slash-commands',
      '--system-prompt', system,
      ...(model ? ['--model', model] : []),
      ...(effort ? ['--effort', effort] : []),
      ...(session ? ['--resume', session] : []),
    ]
    let id = session
    let used: string | undefined
    let error: string | undefined
    let wrote = false
    await runJsonLines({
      program: program()!,
      args,
      cwd,
      env: { VE_MCP_TOKEN: mcp.token },
      input: prompt,
      signal,
      onMessage(message) {
        if (message.type === 'system' && message.subtype === 'init') {
          id = message.session_id
          used = message.model
          const foreign = (message.tools as string[]).filter((t) => !t.startsWith(`mcp__${SERVER}__`))
          if (foreign.length) throw new Error(`Claude Code offered tools beyond the editor's (${foreign.join(', ')}), so the request was stopped.`)
          if (!message.tools.length) throw new Error("Claude Code couldn't connect to the editor's tools.")
        } else if (message.type === 'stream_event') {
          const event = message.event
          if (event.type === 'content_block_start' && event.content_block.type === 'text' && wrote) emit({ type: 'break' })
          if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
            wrote = true
            emit({ type: 'text', text: event.delta.text })
          }
        } else if (message.type === 'result' && message.is_error) {
          error = message.result || message.errors?.join(' ') || message.subtype
        }
      },
    }).catch((failure: Error) => {
      // The result line explains a failure better than the exit code.
      if (!error) throw failure
    })
    return { session: id, model: used, error }
  },
}
