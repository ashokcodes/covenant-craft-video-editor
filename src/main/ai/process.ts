/** Running a harness as a child process that reports in lines of JSON. */
import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { delimiter, join } from 'node:path'

/**
 * The first of the given places, or folder on PATH, holding the program. Names are given
 * as on Windows; elsewhere the program has no .exe ending.
 */
export function findProgram(name: string, places: string[] = []): string | null {
  const onPath = (process.env.PATH ?? '').split(delimiter).filter(Boolean).map((dir) => join(dir, name))
  const paths = [...places, ...onPath]
  const native = process.platform === 'win32' ? paths : paths.map((path) => path.replace(/\.exe$/, ''))
  return native.find((path) => existsSync(path)) ?? null
}

export function environment(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...extra }
  // Set when the editor is itself started from one of these tools; it would confuse a new one.
  for (const name of ['ELECTRON_RUN_AS_NODE', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT']) delete env[name]
  return env
}

export const output = (program: string, args: string[], cwd?: string): Promise<string> =>
  new Promise((resolve, reject) => {
    execFile(program, args, { cwd, env: environment(), windowsHide: true, timeout: 30_000, maxBuffer: 1 << 24 }, (error, stdout) =>
      error ? reject(error) : resolve(stdout),
    )
  })

/** Ends a process along with anything it started. */
function kill(pid: number): void {
  if (process.platform === 'win32') execFile('taskkill', ['/pid', String(pid), '/t', '/f'], { windowsHide: true }, () => {})
  else process.kill(pid, 'SIGTERM')
}

interface Run {
  program: string
  args: string[]
  cwd: string
  env: Record<string, string>
  /** Given on standard input, which avoids limits and quoting on the command line. */
  input: string
  signal: AbortSignal
  onMessage: (message: Record<string, any>) => void
  /** Lines the program writes to its error stream, as they arrive. */
  onLog?: (line: string) => void
}

export function runJsonLines({ program, args, cwd, env, input, signal, onMessage, onLog }: Run): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error('Stopped'))
    const child = spawn(program, args, { cwd, env: environment(env), windowsHide: true })
    let pending = ''
    let errors = ''
    let failure: Error | null = null
    const stop = () => child.pid && kill(child.pid)
    signal.addEventListener('abort', stop)

    // A listener can call the run off by throwing.
    const guard = (listen: () => void) => {
      if (failure || signal.aborted) return
      try {
        listen()
      } catch (error) {
        failure = error as Error
        stop()
      }
    }
    const line = (text: string) => {
      if (!text.trimStart().startsWith('{')) return
      let message: Record<string, any>
      try {
        message = JSON.parse(text)
      } catch {
        return
      }
      guard(() => onMessage(message))
    }
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (data: string) => {
      const lines = (pending + data).split('\n')
      pending = lines.pop()!
      lines.forEach(line)
    })
    child.stderr.setEncoding('utf8')
    let partial = ''
    child.stderr.on('data', (data: string) => {
      errors = (errors + data).slice(-2000)
      const lines = (partial + data).split('\n')
      partial = lines.pop()!
      if (onLog) lines.forEach((text) => guard(() => onLog(text)))
    })
    child.on('error', (error) => (failure = error))
    child.on('close', (code) => {
      line(pending)
      signal.removeEventListener('abort', stop)
      if (signal.aborted) reject(new Error('Stopped'))
      else if (failure) reject(failure)
      else if (code !== 0) reject(new Error(errors.trim().split('\n').slice(-3).join(' ') || `Exited with code ${code}`))
      else resolve()
    })
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}
