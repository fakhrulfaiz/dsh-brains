/** Setting Claude Code up, on DSH's real loop, with the pretend `claude` as a real process. */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess'
import { expect, it, vi } from 'vitest'
import * as claudeCode from '../src/claude-code/index.ts'
import { signInLink } from '../src/claude-code/sign-in.ts'
import * as core from '../src/index.ts'
import { ACTION_PATH, routes, STATE_PATH, type AgentRow } from '../src/web.ts'

const PRETEND = fileURLToPath(new URL('claude.mjs', import.meta.url))
const SECRET = 'sk-ant-test-0123456789'

/** A config field as the loader hands it over: it can change while the plugin runs. */
const field = <T>(value: T) => ({ value, get() { return this.value } })

async function setup(env: Record<string, string> = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'cli-agents-'))
  const auth = join(folder, 'auth.json')
  const config = { command: field<string | undefined>(undefined), model: field<string | undefined>(undefined), enabled: field<boolean | undefined>(true), env: { PRETEND_AUTH: auth, ...env } }
  const defaults: Record<string, unknown> = { enabled: true }
  const keys = new Map<string, string>()
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(core)
  ctx.provide('subprocess', {
    spawn({ argv, cwd, env: given, signal }: SubprocessSpawnSpec) {
      const [program, args] = argv[0] === 'claude' || argv[0] === 'other-claude'
        ? [process.execPath, [PRETEND, ...argv.slice(1), ...(argv[0] === 'claude' ? [] : ['--other'])]] : [argv[0]!, argv.slice(1)]
      const child = spawn(program, args, { cwd, env: { ...process.env, ANTHROPIC_API_KEY: undefined, ...given } })
      signal?.addEventListener('abort', () => { child.kill() })
      return {
        stdin: child.stdin, stdout: child.stdout, stderr: child.stderr, terminate: () => { child.kill() },
        done: new Promise((resolve, reject) => { child.once('error', reject); child.once('close', (exitCode, by) => { resolve({ exitCode, signal: by }) }) }),
      }
    },
  })
  ctx.provide('settings', {
    configure: () => () => {},
    mutate: async (_id: string, ops: Array<{ op: string; path: string[]; value?: unknown }>) => {
      for (const { op, path: [name], value } of ops) (config as unknown as Record<string, { value: unknown }>)[name!]!.value = op === 'set' ? value : defaults[name!]
    },
  })
  ctx.provide('credentials', {
    resolve: async (ref: string) => keys.has(ref) ? { value: keys.get(ref)!, source: 'file' } : undefined,
    describe: async (ref: string) => ({ configured: keys.has(ref), writable: true }),
    set: async (ref: string, value: string) => { keys.set(ref, value) },
    unset: async (ref: string) => { keys.delete(ref) },
  })
  const loop = await mountAgentLoopTestHarness(ctx)
  await ctx.plugin({
    name: claudeCode.name,
    inject: claudeCode.inject,
    apply(child: Context) {
      Object.assign(child.fiber, { entry: { options: { id: 'cli-agents-claude-code' } } })
      claudeCode.apply(child, config)
    },
  })
  const all = routes(ctx.cliAgents)
  const state = async (): Promise<AgentRow> => ((await (await all.find(route => route.path === STATE_PATH)!.fetch(new Request(`http://x${STATE_PATH}`))).json()) as { agents: AgentRow[] }).agents[0]!
  const post = (body: string, type = 'application/json') => all.find(route => route.path === ACTION_PATH)!.fetch(new Request(`http://x${ACTION_PATH}`, { method: 'POST', headers: { 'content-type': type }, body }))
  const act = async (action: Record<string, unknown>) => {
    const response = await post(JSON.stringify({ agent: 'claude-code', ...action }))
    return { status: response.status, ...await response.json() as { code?: string; error?: string } }
  }
  const checked = async (): Promise<AgentRow> => { await act({ action: 'check' }); return state() }
  const menu = async (): Promise<string[]> => (await ctx.llm.listModels('brain')).map(model => model.id)
  return { ctx, loop, config, folder, auth, keys, state, checked, act, post, menu }
}

type Setup = Awaited<ReturnType<typeof setup>>

async function chat(c: Setup) {
  const agent: Agent = await c.loop.create('chat-1' as SessionId, { provider: 'brain', model: 'brain/claude-code' })
  const idle = (): Promise<void> => new Promise((resolve) => {
    const off = c.ctx.on('agent/status', ({ agent: which, status }) => { if (which === agent && status === 'idle') { off(); resolve() } })
  })
  const say = (text: string): Promise<void> => { const done = idle(); agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })); return done }
  const answers = async (): Promise<string[]> => (await agent.session.readEvents()).flatMap(event => event.type === 'assistant/message'
    ? [(event.data as unknown as { message: { content: Array<{ text?: string }> } }).message.content.map(block => block.text ?? '').join('')] : [])
  return { say, answers }
}

it('says whether the program is there and signed in, and never whose it is', async () => {
  const c = await setup()
  c.config.command.value = '/nowhere/claude'
  expect((await c.checked()).status).toMatchObject({ kind: 'not-installed', install: expect.stringContaining('claude.ai/install') })
  c.config.command.value = undefined
  expect((await c.checked()).status).toEqual({ kind: 'signed-out' })
  writeFileSync(c.auth, JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'max', email: 'someone@example.com' }))
  const row = await c.checked()
  expect(row.status).toEqual({ kind: 'signed-in', plan: 'Max' })
  expect(JSON.stringify(row)).not.toContain('@')
  await vi.waitFor(async () => { expect((await c.state()).models).toEqual([{ id: 'sonnet', name: 'Sonnet 5.6' }]) }, { timeout: 5000 })
})

it('switched off it leaves the model menu, and comes back', async () => {
  const c = await setup()
  expect(await c.menu()).toContain('brain/claude-code')
  await c.act({ action: 'save', enabled: false })
  expect(await c.menu()).toEqual([])
  expect((await c.state()).enabled).toBe(false)
  await c.act({ action: 'save', enabled: true })
  expect(await c.menu()).toContain('brain/claude-code')
})

it('a changed model or program counts from the next answer, and a running answer goes on', async () => {
  const c = await setup()
  const talk = await chat(c)
  const go = join(c.folder, 'go')
  const first = talk.say(`wait ${go}`)
  await new Promise(resolve => setTimeout(resolve, 300))
  expect(await c.act({ action: 'save', model: 'sonnet', command: 'other-claude' })).toMatchObject({ status: 200 })
  writeFileSync(go, '')
  await first
  await talk.say('args')
  const [before, after] = await talk.answers()
  expect(before).not.toContain('--model')
  expect(after).toContain('"--model","sonnet"')
  expect(after).toContain('--other')
  // Back to the default takes the value out; a path with something after it is not taken.
  await c.act({ action: 'save', model: null, command: 'claude' })
  expect([c.config.model.value, c.config.command.value]).toEqual([undefined, undefined])
  expect(await c.act({ action: 'save', command: 'claude --dangerously' })).toMatchObject({ status: 400, code: 'bad-command' })
})

it('keeps an API key that only the program gets', async () => {
  const c = await setup()
  const talk = await chat(c)
  await c.act({ action: 'set-key', key: ` ${SECRET} ` })
  expect([...c.keys]).toEqual([[claudeCode.KEY_NAME, SECRET]])
  const row = await c.checked()
  expect(row).toMatchObject({ status: { kind: 'signed-in', apiKey: true }, key: { saved: true, locked: false } })
  expect(JSON.stringify(row)).not.toContain('0123456789')
  await talk.say('args')
  expect((await talk.answers())[0]).toContain(`"key":"${SECRET}"`)
  await c.act({ action: 'remove-key' })
  expect((await c.checked()).status).toEqual({ kind: 'signed-out' })
})

it('signs in with the link of the program and the code of its page', async () => {
  const c = await setup()
  await c.checked()
  expect(await c.act({ action: 'sign-in' })).toMatchObject({ status: 200 })
  expect((await c.state()).signIn).toEqual({ url: 'https://claude.ai/oauth/authorize?code=true' })
  // Half a code: the program asks again, and the same link stays.
  expect(await c.act({ action: 'sign-in-code', code: 'good' })).toMatchObject({ status: 400, code: 'incomplete' })
  expect((await c.state()).signIn?.url).toBeDefined()
  expect(await c.act({ action: 'sign-in-code', code: 'good#code' })).toMatchObject({ status: 200 })
  const row = await c.state()
  expect(row.status).toEqual({ kind: 'signed-in', plan: 'Pro' })
  expect(row.signIn).toBeUndefined()
})

it('a wrong code and a foreign link sign nobody in, and Cancel ends the program', async () => {
  const c = await setup()
  await c.act({ action: 'sign-in' })
  expect(await c.act({ action: 'sign-in-code', code: 'bad#code' })).toMatchObject({ status: 400, code: 'bad-code' })
  expect((await c.state()).signIn).toEqual({ problem: 'bad-code' })

  const pid = join(c.folder, 'pid')
  Object.assign(c.config.env, { PRETEND_PID: pid })
  await c.act({ action: 'sign-in' })
  await vi.waitFor(() => { expect(existsSync(pid)).toBe(true) })
  const [id, browser] = readFileSync(pid, 'utf8').split(' ')
  // The program opens no browser of its own.
  expect(browser).toBe('true')
  await c.act({ action: 'sign-in-cancel' })
  expect(() => process.kill(Number(id), 0)).toThrow()
  expect((await c.state()).signIn).toBeUndefined()

  Object.assign(c.config.env, { PRETEND_LINK: 'https://claude.ai.example.com/oauth' })
  expect(await c.act({ action: 'sign-in' })).toMatchObject({ status: 400, code: 'no-link' })
  expect(signInLink('https://platform.claude.com/x')).toBeDefined()
  for (const link of ['http://claude.ai/x', 'https://evilclaude.ai/x', 'https://claude.ai@example.com/x', 'https://claude.ai:8443/x']) expect(signInLink(link)).toBeUndefined()
})

it('the route takes only small JSON that it knows', async () => {
  const c = await setup()
  expect((await c.post('action=check', 'application/x-www-form-urlencoded')).status).toBe(415)
  expect((await c.post(`{"action":"check","more":"${'x'.repeat(9000)}"}`)).status).toBe(413)
  expect((await c.post('{')).status).toBe(400)
  expect(await c.act({ action: 'logout' })).toMatchObject({ status: 400, error: 'unknown action' })
  expect(await c.act({ action: 'check', agent: 'codex' })).toMatchObject({ status: 404 })
})

it('the row declares which settings change while it runs', () => {
  const config = claudeCode.Config({ command: 'x', env: { A: 'b' } }) as unknown as { command: { get(): string }; enabled: { get(): boolean }; env: unknown }
  expect([config.command.get(), config.enabled.get(), config.env]).toEqual(['x', true, { A: 'b' }])
})
