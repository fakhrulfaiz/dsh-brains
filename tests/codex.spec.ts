/** Codex on DSH's real loop, beside Claude Code, with the pretend `codex` as a real process. */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import type { SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess'
import { afterEach, expect, it, vi } from 'vitest'
import * as claudeCode from '../src/claude-code/index.ts'
import { answer } from '../src/codex/answer.ts'
import * as codex from '../src/codex/index.ts'
import { signInLink } from '../src/codex/sign-in.ts'
import { commandOf } from '../src/codex/steps.ts'
import * as core from '../src/index.ts'
import { STEP, type StepRecord } from '../src/index.ts'
import { ACTION_PATH, routes, STATE_PATH, type AgentRow } from '../src/web.ts'

const PRETEND: Record<string, string> = Object.fromEntries(['claude', 'codex'].map(name => [name, fileURLToPath(new URL(`${name}.mjs`, import.meta.url))]))
const SECRET = 'sk-test-0123456789'

const field = <T>(value: T) => ({ value, get() { return this.value } })
const running: Array<Promise<unknown>> = []
afterEach(async () => { await Promise.all(running.splice(0)) })

async function setup() {
  const folder = mkdtempSync(join(tmpdir(), 'cli-agents-codex-'))
  const auth = join(folder, 'auth.json')
  const threads = join(folder, 'threads')
  const pid = join(folder, 'pid')
  const signedIn = (account: Record<string, unknown> = { type: 'chatgpt', planType: 'plus', email: 'someone@example.com' }) => { writeFileSync(auth, JSON.stringify(account)) }
  signedIn()
  const env: Record<string, string> = { PRETEND_AUTH: auth, PRETEND_THREADS: threads, PRETEND_PID: pid }
  const config = { command: field<string | undefined>(undefined), model: field<string | undefined>(undefined), enabled: field<boolean | undefined>(true), env }
  const keys = new Map<string, string>()
  const host = { mode: 'workspace-write' }
  const approval = vi.fn(async (_request: Record<string, unknown>) => 'allowed-once')
  const questions = vi.fn(async (_request: unknown) => ({ answers: [{ id: 'colour', selected: ['Red'] }] }))
  const pids: number[] = []
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(core)
  ctx.provide('sandboxPolicy', { resolve: () => ({ mode: host.mode }) })
  ctx.provide('approval', { request: approval })
  ctx.provide('userQuestions', { ask: questions })
  ctx.provide('subprocess', {
    spawn({ argv, cwd, env: given, signal }: SubprocessSpawnSpec) {
      const pretend = PRETEND[argv[0]!]
      const [program, args] = pretend === undefined ? [argv[0]!, argv.slice(1)] : [process.execPath, [pretend, ...argv.slice(1)]]
      const child = spawn(program, args, { cwd, env: { ...process.env, CODEX_THREAD_ID: 'outer', CLI_AGENTS_CODEX_API_KEY: undefined, ...given } })
      signal?.addEventListener('abort', () => { child.kill() })
      const done = new Promise<{ exitCode: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => { child.once('error', reject); child.once('close', (exitCode, by) => { resolve({ exitCode, signal: by }) }) })
      if (child.pid !== undefined) pids.push(child.pid)
      running.push(done.catch(() => undefined))
      return { stdin: child.stdin, stdout: child.stdout, stderr: child.stderr, terminate: () => { child.kill() }, done }
    },
  })
  ctx.provide('settings', {
    configure: () => () => {},
    mutate: async (_id: string, ops: Array<{ op: string; path: string[]; value?: unknown }>) => {
      for (const { op, path: [name], value } of ops) (config as unknown as Record<string, { value: unknown }>)[name!]!.value = op === 'set' ? value : name === 'enabled' ? true : undefined
    },
  })
  ctx.provide('credentials', {
    resolve: async (ref: string) => keys.has(ref) ? { value: keys.get(ref)!, source: 'file' } : undefined,
    describe: async (ref: string) => ({ configured: keys.has(ref), writable: true }),
    set: async (ref: string, value: string) => { keys.set(ref, value) },
    unset: async (ref: string) => { keys.delete(ref) },
  })
  const loop = await mountAgentLoopTestHarness(ctx)
  for (const [plugin, settings] of [[claudeCode, { env: { PRETEND_AUTH: join(folder, 'claude.json') } }], [codex, config]] as const) {
    await ctx.plugin({
      name: plugin.name,
      inject: plugin.inject,
      apply(child: Context) {
        Object.assign(child.fiber, { entry: { options: { id: plugin.name } } })
        plugin.apply(child, settings)
      },
    })
  }
  const all = routes(ctx.cliAgents)
  const states = async (): Promise<AgentRow[]> => ((await (await all.find(route => route.path === STATE_PATH)!.fetch(new Request(`http://x${STATE_PATH}`))).json()) as { agents: AgentRow[] }).agents
  const state = async (): Promise<AgentRow> => (await states()).find(row => row.id === 'codex')!
  const act = async (action: Record<string, unknown>) => {
    const response = await all.find(route => route.path === ACTION_PATH)!.fetch(new Request(`http://x${ACTION_PATH}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'codex', ...action }) }))
    return { status: response.status, ...await response.json() as { code?: string } }
  }
  const checked = async (): Promise<AgentRow> => { await act({ action: 'check' }); return state() }
  const menu = async (): Promise<string[]> => (await ctx.llm.listModels('brain')).map(model => model.id)
  return { ctx, loop, config, env, auth, threads, pid, pids, keys, host, approval, questions, signedIn, states, state, act, checked, menu }
}

async function chat(c: Awaited<ReturnType<typeof setup>>, model = 'brain/codex') {
  const agent: Agent = await c.loop.create('chat-1' as SessionId, { provider: 'brain', model })
  const idle = (): Promise<void> => new Promise((resolve) => {
    const off = c.ctx.on('agent/status', ({ agent: which, status }) => { if (which === agent && status === 'idle') { off(); resolve() } })
  })
  const say = (text: string): Promise<void> => { const done = idle(); agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })); return done }
  const events = () => agent.session.readEvents()
  const answers = async (): Promise<string[]> => (await events()).flatMap(event => event.type === 'assistant/message'
    ? [(event.data as unknown as { message: { content: Array<{ text?: string }> } }).message.content.map(block => block.text ?? '').join('')] : [])
  const steps = async () => (await events()).flatMap((event) => { const record = pluginRecordOf(event); return record?.type === STEP ? [(record.data as StepRecord).step] : [] })
  return { agent, say, answers, steps, events }
}

const gone = (pid: number): void => { expect(() => process.kill(pid, 0)).toThrow() }

it('answers with its steps: a command and its edits under names the page knows, and what this turn used', async () => {
  const c = await setup()
  const talk = await chat(c, 'brain/codex@gpt-small')
  await talk.say('steps')
  expect(await talk.answers()).toEqual(['Done.'])
  const steps = await talk.steps()
  expect(steps.map(step => step.kind === 'call' ? `${step.name} ${step.input}` : step.kind === 'said' ? step.text : step.output)).toEqual([
    'I look first.',
    'Bash {"command":"ls"}', 'a.txt\n',
    'Edit {"file_path":"/w/a.txt","old_string":"one\\ntwo","new_string":"one\\nthree"}', 'Write {"file_path":"/w/b.txt","content":"new\\n"}', '', '',
    'TodoWrite {"todos":[{"content":"Look","status":"completed"},{"content":"Change","status":"in_progress"}]}', '',
  ])
  const usage = (await talk.events()).flatMap(event => event.type === 'assistant/message' ? [(event.data as { usage?: unknown }).usage] : [])
  expect(usage).toEqual([expect.objectContaining({ inputTokens: 12, cacheReadTokens: 8, outputTokens: 10 })])
  for (const id of c.pids) gone(id)
})

it('goes on in its thread, and when the thread is gone it is asked again with the conversation', async () => {
  const c = await setup()
  const talk = await chat(c)
  await talk.say('Hello')
  await talk.say('args')
  expect(JSON.parse((await talk.answers())[1]!)).toMatchObject({ settings: { threadId: 'thread-1' } })
  rmSync(c.threads)
  await talk.say('And now?')
  expect((await talk.answers())[2]).toMatch(/User: Hello[\s\S]*<\/earlier-in-this-chat>\n\nAnd now\?$/)
})

it('may do what the chat allows, in the chat\'s folder, with pictures and the chosen model', async () => {
  const c = await setup()
  const talk = await chat(c, 'brain/codex@gpt-small')
  for (const mode of ['read-only', 'workspace-write', 'danger-full-access']) {
    c.host.mode = mode
    await talk.say('args')
  }
  const [read, write, full] = (await talk.answers()).map(answer => JSON.parse(answer) as { settings: Record<string, unknown>; turnSettings: Record<string, unknown>; nested: unknown; args: string[] })
  expect([read, write, full].map(one => [one!.settings['sandbox'], one!.turnSettings['approvalPolicy'], (one!.turnSettings['sandboxPolicy'] as { type: string }).type]))
    .toEqual([['read-only', 'on-request', 'readOnly'], ['workspace-write', 'on-request', 'workspaceWrite'], ['danger-full-access', 'never', 'dangerFullAccess']])
  expect(write!.turnSettings).toMatchObject({ model: 'gpt-small', approvalsReviewer: 'user', sandboxPolicy: { networkAccess: false, writableRoots: [] } })
  expect(write).toMatchObject({ nested: null, args: ['app-server'] })

  const out = { step: () => {}, session: () => {} }
  const end = await answer(c.ctx, { env: c.env }, { chat: 'chat-1', text: 'args', images: [{ mediaType: 'image/png', data: 'aGk=' }], signal: new AbortController().signal }, out)
  expect(JSON.parse((end as { answer: string }).answer).input[1]).toEqual({ type: 'image', url: 'data:image/png;base64,aGk=' })

  const words: string[] = []
  await answer(c.ctx, { env: c.env }, { chat: 'chat-1', text: 'steps', signal: new AbortController().signal }, { ...out, words: piece => { words.push(piece) } })
  expect(words).toEqual(['Do', 'ne.'])
})

it('asks the person, takes no for an answer, and answers every request', async () => {
  const c = await setup()
  const talk = await chat(c)
  await talk.say('ask')
  expect(JSON.parse((await talk.answers())[0]!)).toEqual({ decision: 'accept', file: 'accept', network: true, colour: 'Red', tool: 'accept', unknown: true })
  expect(c.approval.mock.calls[0]![0]).toMatchObject({ toolName: 'Bash', callId: 'c1', reason: 'Codex wants to run: curl example.com' })
  expect(c.approval.mock.calls[1]![0]).toMatchObject({ toolName: 'Edit', reason: 'Codex wants to change /elsewhere/x' })

  c.approval.mockImplementation(async () => 'rejected')
  await talk.say('ask')
  expect(JSON.parse((await talk.answers())[1]!)).toMatchObject({ decision: 'decline', file: 'decline', network: false, tool: 'decline' })
  expect((await talk.steps()).filter(step => step.kind === 'result').at(-1)).toMatchObject({ failed: true, output: 'Not allowed.' })

  // Full access asks nobody; read only changes no file even when the person would say yes.
  c.approval.mockClear()
  c.host.mode = 'danger-full-access'
  await talk.say('ask')
  expect(c.approval).not.toHaveBeenCalled()
  c.approval.mockImplementation(async () => 'allowed-once')
  c.host.mode = 'read-only'
  await talk.say('ask')
  expect(JSON.parse((await talk.answers())[3]!)).toMatchObject({ decision: 'accept', file: 'decline' })
})

it('Stop interrupts the turn and leaves no process', async () => {
  const c = await setup()
  const talk = await chat(c)
  writeFileSync(c.pid, '')
  const done = talk.say('hang')
  await vi.waitFor(async () => { expect(await talk.steps()).toHaveLength(1) }, { timeout: 5000 })
  talk.agent.cancel({ kind: 'user' })
  await done
  await vi.waitFor(() => { expect(readFileSync(c.pid, 'utf8')).toContain('interrupted') })
  await Promise.all(running)
  for (const id of c.pids) gone(id)
})

it('says what is wrong in words the person can act on', async () => {
  const c = await setup()
  await chat(c)
    const ask = (text: string, config: codex.CodexConfig = { env: c.env }) => answer(c.ctx, config, { chat: 'chat-1', text, signal: new AbortController().signal }, { step: () => {}, session: () => {} })
  expect(await ask('limit')).toMatchObject({ ok: false, problem: expect.stringContaining('usage limit') })
  expect(await ask('hi', { command: '/nowhere/codex' })).toMatchObject({ ok: false, problem: expect.stringContaining('npm install -g @openai/codex') })
  rmSync(c.auth)
  expect(await ask('hi')).toMatchObject({ ok: false, problem: expect.stringContaining('not signed in') })
})

it('stands beside Claude Code in the model menu without hidden models, and leaves it when switched off', async () => {
  const c = await setup()
  await vi.waitFor(async () => { expect(await c.menu()).toEqual(['brain/claude-code', 'brain/claude-code@sonnet', 'brain/codex', 'brain/codex@gpt-big', 'brain/codex@gpt-small']) }, { timeout: 5000 })
  expect((await c.states()).map(row => row.name)).toEqual(['Claude Code', 'Codex'])
  await c.act({ action: 'save', enabled: false })
  expect((await c.menu()).filter(id => id.startsWith('brain/codex'))).toEqual([])
  await c.act({ action: 'save', enabled: true })
  expect(await c.menu()).toContain('brain/codex')
})

it('the card says how Codex is signed in, never whose it is, and keeps a key only for itself', async () => {
  const c = await setup()
  c.config.command.value = '/nowhere/codex'
  expect((await c.checked()).status).toEqual({ kind: 'not-installed', install: 'npm install -g @openai/codex' })
  c.config.command.value = undefined
  const row = await c.checked()
  expect(row.status).toEqual({ kind: 'signed-in', plan: 'Plus' })
  expect(JSON.stringify(row)).not.toContain('@example')
  c.signedIn({ type: 'chatgpt', planType: 'plus', ended: true })
  expect((await c.checked()).status).toEqual({ kind: 'signed-out' })
  rmSync(c.auth)
  expect((await c.checked()).status).toEqual({ kind: 'signed-out' })

  await c.act({ action: 'set-key', key: SECRET })
  expect([...c.keys]).toEqual([[codex.KEY_NAME, SECRET]])
  const keyed = await c.checked()
  expect(keyed).toMatchObject({ status: { kind: 'signed-in', apiKey: true }, key: { saved: true } })
  expect(JSON.stringify(keyed)).not.toContain(SECRET)
  const talk = await chat(c)
  await talk.say('args')
  const given = JSON.parse((await talk.answers())[0]!) as { key: string; args: string[]; settings: { modelProvider: string; config: unknown } }
  expect(given.key).toBe(SECRET)
  expect(given.args.join(' ')).toContain('env_key="CLI_AGENTS_CODEX_API_KEY"')
  expect(given.args.join(' ')).not.toContain(SECRET)
  expect(given.settings).toMatchObject({ modelProvider: 'cli_agents', config: { 'shell_environment_policy.exclude': ['MINE', codex.KEY_NAME] } })
  // Nothing logged in with the key: the person's own sign-in file is left alone.
  expect(existsSync(c.auth)).toBe(false)
})

it('signs in with a link and a code to type there; a foreign link signs nobody in and Cancel ends it', async () => {
  const c = await setup()
  rmSync(c.auth)
  await c.checked()
  expect(await c.act({ action: 'sign-in' })).toMatchObject({ status: 200 })
  expect(await c.state()).toMatchObject({ pending: true, signIn: { url: 'https://auth.openai.com/codex/device', showCode: 'ABCD-EF123' } })
  writeFileSync(`${c.auth}.typed`, '')
  await vi.waitFor(async () => { expect(await c.state()).toMatchObject({ status: { kind: 'signed-in', plan: 'Plus' } }) }, { timeout: 5000 })
  expect((await c.state()).signIn).toBeUndefined()

  rmSync(c.auth)
  rmSync(`${c.auth}.typed`)
  await c.checked()
  await c.act({ action: 'sign-in' })
  const id = Number(readFileSync(c.pid, 'utf8'))
  await c.act({ action: 'sign-in-cancel' })
  gone(id)
  expect((await c.state()).signIn).toBeUndefined()

  c.env['PRETEND_LINK'] = 'https://openai.com.example.com/device'
  expect(await c.act({ action: 'sign-in' })).toMatchObject({ status: 400, code: 'no-link' })
  expect(signInLink('https://chatgpt.com/x')).toBeDefined()
  for (const link of ['http://openai.com/x', 'https://evilopenai.com/x', 'https://openai.com@example.com/x']) expect(signInLink(link)).toBeUndefined()
  expect(await c.act({ action: 'sign-in-code', code: 'x' })).toMatchObject({ status: 400 })
})

it('shows the command, not the shell around it', () => {
  expect(commandOf(`/bin/bash -lc 'echo '\\''a b'\\'''`)).toBe("echo 'a b'")
  expect(commandOf('/usr/bin/zsh -c "echo \\"$HOME\\""')).toBe('echo "$HOME"')
  expect(commandOf('git status')).toBe('git status')
})
