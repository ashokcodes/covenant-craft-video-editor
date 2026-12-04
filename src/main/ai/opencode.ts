/**
 * OpenCode, which reaches many providers. It runs as an agent of our own whose only tools
 * are the editor's.
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AiModel, HarnessInfo } from '../../model/assistant'
import type { Harness } from './harness'
import { findProgram, output, runJsonLines } from './process'

const SERVER = 'editor'
const AGENT = 'video-editor'

const program = () =>
  findProgram('opencode.exe', [
    join(process.env.APPDATA ?? '', 'npm', 'node_modules', 'opencode-ai', 'bin', 'opencode.exe'),
    join(homedir(), '.opencode', 'bin', 'opencode.exe'),
  ])

/** Reads `opencode models --verbose`: each model's name on a line, then its description as JSON. */
export function parseModels(listing: string): AiModel[] {
  return listing
    .replace(/\r/g, '')
    .split(/\n(?=[^\s{}"[\]]+\/\S+\n\{)/)
    .flatMap((block) => {
      const brace = block.indexOf('{')
      if (brace < 0) return []
      try {
        const name = block.slice(0, brace).trim()
        const model = JSON.parse(block.slice(brace))
        // Without tool calls a model can't edit anything.
        if (model.capabilities?.toolcall === false) return []
        const free = model.cost?.input === 0 && model.cost?.output === 0
        return [{ id: name, label: `${model.name ?? name} (${name.split('/')[0]}${free ? ', free' : ''})`, efforts: Object.keys(model.variants ?? {}) }]
      } catch {
        return []
      }
    })
}

/** Trouble that trying again won't cure. */
const HOPELESS = /limit|quota|required|subscri|unauthori[sz]ed|forbidden|api.?key|credential|billing|credit|payment|not found|not supported/i

/** The provider's complaint, if a line of OpenCode's log reports one for our request. */
export function providerError(line: string): string | null {
  if (!/level=ERROR/.test(line) || !/message="stream error"/.test(line) || /small=true/.test(line)) return null
  const quoted = /error\.error="((?:[^"\\]|\\.)*)"/.exec(line)?.[1]
  return quoted ? quoted.replace(/^AI_\w+: /, '').replace(/\\"/g, '"') : 'The provider refused the request'
}

export const opencode: Harness = {
  async info(cwd) {
    const base: HarnessInfo = {
      id: 'opencode',
      name: 'OpenCode',
      available: false,
      detail: 'OpenCode was not found. Install it, then restart the editor.',
      sendsTo:
        "the provider of the model you pick, through OpenCode. Free models may keep or train on what is sent: check their terms",
      models: [],
      customModels: true,
    }
    const path = program()
    if (!path) return base
    try {
      const version = (await output(path, ['--version'], cwd)).trim()
      const models = parseModels(await output(path, ['models', '--verbose'], cwd))
      if (!models.length) return { ...base, detail: 'OpenCode lists no models that can use tools.' }
      return { ...base, available: true, detail: version, models }
    } catch (error) {
      return { ...base, detail: (error as Error).message }
    }
  },

  async run({ model, effort, prompt, session }, { cwd, system, mcp, signal, emit }) {
    const tools = { '*': false, [`${SERVER}_*`]: true }
    const permission = { '*': 'deny', [`${SERVER}_*`]: 'allow' }
    const config = {
      share: 'disabled',
      autoupdate: false,
      mcp: {
        [SERVER]: { type: 'remote', url: mcp.url, oauth: false, enabled: true, headers: { Authorization: 'Bearer {env:VE_MCP_TOKEN}' } },
      },
      agent: { [AGENT]: { mode: 'primary', prompt: system, tools, permission } },
    }
    const args = [
      'run',
      '--pure',
      '--format', 'json',
      // Provider errors only show up in the log, and some are retried silently for a long time.
      '--print-logs',
      '--log-level', 'ERROR',
      '--agent', AGENT,
      ...(model ? ['--model', model] : []),
      ...(effort ? ['--variant', effort] : []),
      ...(session ? ['--session', session] : []),
    ]
    let id = session
    let error: string | undefined
    let wrote = false
    let failures = 0
    await runJsonLines({
      program: program()!,
      args,
      cwd,
      env: { VE_MCP_TOKEN: mcp.token, OPENCODE_CONFIG_CONTENT: JSON.stringify(config) },
      input: prompt,
      signal,
      onLog(line) {
        const complaint = providerError(line)
        if (!complaint) return
        if (HOPELESS.test(complaint) || ++failures >= 4) throw new Error(`${model || 'The model'} could not answer: ${complaint}`)
        emit({ type: 'status', text: `Trying again after: ${complaint}` })
      },
      onMessage(message) {
        id = message.sessionID ?? id
        if (message.type === 'text' && message.part?.text) {
          if (wrote) emit({ type: 'break' })
          wrote = true
          emit({ type: 'text', text: message.part.text })
        } else if (message.type === 'tool_use') {
          const tool = String(message.part?.tool)
          // A model asking for a tool it doesn't have gets an error; only one that ran matters.
          if (!tool.startsWith(`${SERVER}_`) && tool !== 'invalid' && message.part?.state?.status !== 'error') {
            throw new Error(`OpenCode used a tool beyond the editor's (${tool}), so the request was stopped.`)
          }
        } else if (message.type === 'error') {
          error = message.error?.data?.message ?? message.error?.name ?? 'OpenCode reported an error'
        }
      },
    }).catch((failure: Error) => {
      if (!error) throw failure
    })
    if (!wrote && !error) error = 'The model sent no reply.'
    return { session: id, model: model || undefined, error }
  },
}
