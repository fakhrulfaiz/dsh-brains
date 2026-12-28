/** The `codex app-server`: requests and answers both ways, one JSON per line. */
import type { Context } from '@deepseek-ai/cordis'
import type { AgentConfig } from '../agent.ts'
import { object, text, type Json } from '../json.ts'
import * as shared from '../program.ts'

/** `command` defaults to `codex`; `env` may hold the API key under `KEY_NAME`. */
export type CodexConfig = AgentConfig

/**
 * Its own name, never `OPENAI_API_KEY`. The app-server takes no key from the usual variables, and logging in with one would
 * replace the person's `auth.json`; so a key goes to a model provider of our own that reads it from this variable.
 */
export const KEY_NAME = 'CLI_AGENTS_CODEX_API_KEY'
export const PROVIDER = 'cli_agents'
const KEY_ARGS = [
  '-c', `model_provider="${PROVIDER}"`,
  '-c', `model_providers.${PROVIDER}={name="OpenAI",base_url="https://api.openai.com/v1",env_key="${KEY_NAME}",wire_api="responses"}`,
]
/** Of a Codex that this harness itself was started from. */
const OUTER = ['CODEX_SANDBOX', 'CODEX_SANDBOX_NETWORK_DISABLED', 'CODEX_THREAD_ID', 'CODEX_CI']
const END_MS = 5_000
const ASK_MS = 30_000

export const hasKey = (config: CodexConfig): boolean => (config.env?.[KEY_NAME] ?? '') !== ''

export const launch = (config: CodexConfig): shared.Launch =>
  ({ program: config.command ?? 'codex', outer: OUTER, ...(config.env === undefined ? {} : { env: config.env }) })

/** What the program refused, in its words. */
export class Refused extends Error {}

export interface Server {
  /** Says hello; nothing else may be asked before. */
  hello(): Promise<void>
  ask(method: string, params?: Json, ms?: number): Promise<Json>
  /** Answers a request of the program; `result` absent: refused. */
  reply(id: unknown, result: Json | undefined): void
  /** Resolves when the program says no more. */
  closed: Promise<void>
  over: shared.Program['over']
  stderr(): string
  /** Ends it at once. */
  stop(): void
  /** Lets it end by itself, and waits until nothing of it runs any more. */
  end(): Promise<void>
}

/** `hear` gets what the program tells and, with an `id`, what it asks. */
export function connect(ctx: Context, config: CodexConfig, cwd: string, signal: AbortSignal, hear: (method: string, params: Json, id?: unknown) => void = () => {}): Server {
  const program = shared.start(ctx, launch(config), [...(hasKey(config) ? KEY_ARGS : []), 'app-server'], cwd, signal)
  const waiting = new Map<unknown, { resolve(result: Json): void; reject(error: Error): void }>()
  let count = 0
  let isClosed = false
  const gone = (): Error => new Error('Codex ended before it answered')

  const closed = (async () => {
    try {
      for await (const frame of program.frames) {
        const method = text(frame['method'])
        if (method !== '') {
          hear(method, object(frame['params']), frame['id'])
          continue
        }
        const wait = waiting.get(frame['id'])
        if (wait === undefined) continue
        waiting.delete(frame['id'])
        if (frame['error'] === undefined) wait.resolve(object(frame['result']))
        else wait.reject(new Refused(text(object(frame['error'])['message']) || 'Codex refused'))
      }
    } catch {
      // A broken pipe is the end as well.
    } finally {
      isClosed = true
      for (const wait of waiting.values()) wait.reject(gone())
      waiting.clear()
    }
  })()

  const ask: Server['ask'] = (method, params, ms = ASK_MS) => new Promise((resolve, reject) => {
    if (isClosed) { reject(gone()); return }
    const id = ++count
    const timer = setTimeout(() => { waiting.delete(id); reject(new Error(`Codex did not answer "${method}" in time`)) }, ms)
    waiting.set(id, {
      resolve: (result) => { clearTimeout(timer); resolve(result) },
      reject: (error) => { clearTimeout(timer); reject(error) },
    })
    program.send({ id, method, ...(params === undefined ? {} : { params }) })
  })

  return {
    async hello() {
      await ask('initialize', { clientInfo: { name: 'dsh-cli-agents', title: 'DSH CLI Agents', version: '0.1.0' } })
      program.send({ method: 'initialized' })
    },
    ask,
    reply(id, result) {
      program.send({ id, ...(result === undefined ? { error: { code: -32601, message: 'This request cannot be answered here.' } } : { result }) })
    },
    closed,
    over: program.over,
    stderr: program.stderr,
    stop: program.stop,
    async end() {
      program.endInput()
      const timer = setTimeout(() => { program.stop() }, END_MS)
      await program.over
      clearTimeout(timer)
    },
  }
}
