/**
 * A small Model Context Protocol server through which a harness reaches the editor's tools.
 * It listens on this computer only and needs a secret that is new every session.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { type IncomingMessage, type ServerResponse, createServer } from 'node:http'
import type { ToolReply } from '../../model/assistant'
import { TOOLS } from '../../model/assistantTools'

export type CallTool = (name: string, args: Record<string, unknown>) => Promise<ToolReply>

export interface McpServer {
  url: string
  token: string
}

const PROTOCOL = '2025-06-18'
const MAX_BODY = 1 << 20

interface Message {
  jsonrpc: '2.0'
  id?: string | number | null
  method?: string
  params?: { name?: unknown; arguments?: unknown; protocolVersion?: unknown }
}

async function answer(message: Message, call: CallTool): Promise<object | null> {
  // Notifications get no reply.
  if (message.id === undefined || message.id === null || !message.method) return null
  const reply = (result: object) => ({ jsonrpc: '2.0', id: message.id, result })
  switch (message.method) {
    case 'initialize':
      return reply({
        protocolVersion: typeof message.params?.protocolVersion === 'string' ? message.params.protocolVersion : PROTOCOL,
        capabilities: { tools: {} },
        serverInfo: { name: 'video-editor', version: '1.0.0' },
      })
    case 'ping':
      return reply({})
    case 'tools/list':
      return reply({ tools: TOOLS })
    case 'tools/call': {
      const name = String(message.params?.name)
      const args = message.params?.arguments
      if (!TOOLS.some((t) => t.name === name)) return reply({ content: [{ type: 'text', text: `Unknown tool ${name}` }], isError: true })
      try {
        return reply(await call(name, args && typeof args === 'object' ? (args as Record<string, unknown>) : {}))
      } catch (error) {
        return reply({ content: [{ type: 'text', text: (error as Error).message }], isError: true })
      }
    }
    default:
      return { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } }
  }
}

function read(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = []
    let size = 0
    request.on('data', (part: Buffer) => {
      size += part.length
      if (size > MAX_BODY) request.destroy(new Error('Too large'))
      else parts.push(part)
    })
    request.on('end', () => resolve(Buffer.concat(parts).toString('utf8')))
    request.on('error', reject)
  })
}

export function startMcpServer(call: CallTool): Promise<McpServer> {
  const token = randomBytes(32).toString('hex')
  const expected = Buffer.from(`Bearer ${token}`)

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    const given = Buffer.from(request.headers.authorization ?? '')
    // Web pages send an Origin; the harnesses don't.
    if (request.headers.origin || given.length !== expected.length || !timingSafeEqual(given, expected)) {
      return void response.writeHead(401).end()
    }
    if (request.method !== 'POST' || request.url !== '/mcp') return void response.writeHead(405, { Allow: 'POST' }).end()
    let body: Message | Message[]
    try {
      body = JSON.parse(await read(request))
    } catch {
      return void response.writeHead(400).end()
    }
    const replies = (await Promise.all((Array.isArray(body) ? body : [body]).map((m) => answer(m, call)))).filter(Boolean)
    if (replies.length === 0) return void response.writeHead(202).end()
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(Array.isArray(body) ? replies : replies[0]))
  }

  const server = createServer((request, response) => {
    handle(request, response).catch(() => response.destroy())
  })
  // Rendering a frame or a long conversation must not be cut off.
  server.requestTimeout = 0
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.unref()
      const { port } = server.address() as { port: number }
      resolve({ url: `http://127.0.0.1:${port}/mcp`, token })
    })
  })
}
