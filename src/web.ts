/**
 * The server side of the CLI agents settings page: two exact routes under `/api`. The harness's connection
 * checks Host, Origin and sign-in before a request gets here, and lets the owner only through:
 * an exact route answers 403 to every other peer.
 */
import type { Context } from '@deepseek-ai/cordis'
import { SetupError, type Setups } from './setup.ts'
import type { AgentSetup, AgentState } from './types.ts'

export const name = 'cli-agents-web'
export const STATE_PATH = '/api/cli-agents/state'
export const ACTION_PATH = '/api/cli-agents/action'

const MAX_BODY = 8_000

export type AgentRow = AgentState & { id: string; name: string }

interface FetchRoute {
  path: string
  methods: readonly ('GET' | 'POST')[]
  requestBody: 'buffered'
  fetch(request: Request): Promise<Response>
}

type Warn = (message: string) => void

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

const reason = (error: unknown): string => error instanceof Error ? error.message : String(error)

async function answer(work: () => Promise<unknown>, warn: Warn): Promise<Response> {
  try {
    return json(200, await work())
  } catch (error) {
    if (error instanceof SetupError) return json(error.status, { error: error.message, ...(error.code === undefined ? {} : { code: error.code }) })
    warn(`cli-agents: ${reason(error)}`)
    return json(500, { error: 'it did not work; the reason is in the log' })
  }
}

async function rowOf(setup: AgentSetup, warn: Warn): Promise<AgentRow> {
  try {
    return { id: setup.id, name: setup.name, ...await setup.state() }
  } catch (error) {
    warn(`cli-agents: ${setup.id}: ${reason(error)}`)
    const status = { kind: 'error' as const, problem: 'it did not work; the reason is in the log' }
    return { id: setup.id, name: setup.name, status, enabled: true, model: null, models: [], command: null, program: setup.id, canSave: false }
  }
}

const string = (value: unknown): string => {
  if (typeof value !== 'string') throw new SetupError(400, 'a text is missing')
  return value
}

const choice = (value: unknown): string | null => value === null ? null : string(value)

async function act(setups: Setups, body: unknown): Promise<void> {
  const request = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>
  const setup = setups.list().find(row => row.id === request['agent'])
  if (setup === undefined) throw new SetupError(404, 'there is no such agent')
  const need = <T>(value: T | undefined): T => {
    if (value === undefined) throw new SetupError(400, 'this agent cannot do that')
    return value
  }
  switch (request['action']) {
    case 'check': return setup.check()
    case 'save': return setup.save({
      ...(typeof request['enabled'] === 'boolean' ? { enabled: request['enabled'] } : {}),
      ...(request['model'] === undefined ? {} : { model: choice(request['model']) }),
      ...(request['command'] === undefined ? {} : { command: choice(request['command']) }),
    })
    case 'set-key': return need(setup.setKey).call(setup, string(request['key']))
    case 'remove-key': return need(setup.removeKey).call(setup)
    case 'sign-in': return need(setup.signIn).start()
    case 'sign-in-code': return need(setup.signIn?.code).call(setup.signIn, string(request['code']))
    case 'sign-in-cancel': return need(setup.signIn).cancel()
    default: throw new SetupError(400, 'unknown action')
  }
}

export function routes(setups: Setups, warn: Warn = () => {}): FetchRoute[] {
  return [
    { path: STATE_PATH, methods: ['GET'], requestBody: 'buffered', fetch: () => answer(async () => ({ agents: await Promise.all(setups.list().map(setup => rowOf(setup, warn))) }), warn) },
    {
      path: ACTION_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: request => answer(async () => {
        // A form on another site cannot send this type without asking first.
        if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) throw new SetupError(415, 'send JSON')
        const text = await request.text()
        if (text.length > MAX_BODY) throw new SetupError(413, 'too large')
        let body: unknown
        try { body = JSON.parse(text) } catch { throw new SetupError(400, 'not JSON') }
        await act(setups, body)
        return { ok: true }
      }, warn),
    },
  ]
}

export function apply(ctx: Context): void {
  // Without a web server (terminal, SDK) these services are not there and nothing is registered.
  ctx.inject(['cliAgents', 'connection'] as never[], (child) => {
    const host = child as unknown as {
      cliAgents: Setups
      connection: { fetch: { register(route: FetchRoute): () => Promise<void> } }
      logger: { warn(message: string): void }
    }
    for (const route of routes(host.cliAgents, message => host.logger.warn(message))) {
      child.effect(() => host.connection.fetch.register(route))
    }
  })
}
