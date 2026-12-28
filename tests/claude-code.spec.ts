/** The Claude Code connector with a pretend `claude` program, started as a real process. */
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type { SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess'
import { expect, it, vi } from 'vitest'
import { apply } from '../src/claude-code/index.ts'
import type { Brain, BrainEnd, BrainQuestion, BrainStep } from '../src/index.ts'

const PRETEND = fileURLToPath(new URL('claude.mjs', import.meta.url))

function setup(mode: string, services: Record<string, unknown> = {}, command?: string) {
  let brain!: Brain
  const all: Record<string, unknown> = { sandboxPolicy: { resolve: () => ({ mode }) }, workingDirectory: { get: () => tmpdir() }, ...services }
  const ctx = {
    effect: (run: () => unknown) => { run() },
    on: () => undefined,
    inject: () => undefined,
    fiber: {},
    get: (name: string) => all[name],
    brains: { register: (given: Brain) => { brain = given; return () => undefined } },
    agents: { get: (id: string) => ({ id, session: { header: {} } }) },
    subprocess: {
      spawn({ argv, cwd, env, signal }: SubprocessSpawnSpec) {
        const args = command === undefined ? [PRETEND, ...argv.slice(1)] : argv.slice(1)
        const child = spawn(command ?? process.execPath, args, { cwd, env: { ...process.env, CLAUDECODE: '1', ...env } })
        signal?.addEventListener('abort', () => { child.kill() })
        return {
          stdin: child.stdin, stdout: child.stdout, stderr: child.stderr, terminate: () => { child.kill() },
          done: new Promise((resolve, reject) => { child.once('error', reject); child.once('close', (exitCode, by) => { resolve({ exitCode, signal: by }) }) }),
        }
      },
    },
  }
  apply(ctx as unknown as Context, { env: { ANTHROPIC_API_KEY: 'k' } })
  const steps: BrainStep[] = []
  const sessions: string[] = []
  const ask = (text: string, more: Partial<BrainQuestion> = {}): Promise<BrainEnd> =>
    brain.answer({ chat: 'chat-1', text, signal: new AbortController().signal, ...more }, { step: (step) => { steps.push(step) }, session: (id) => { sessions.push(id) } })
  return { brain, ask, steps, sessions }
}

it('starts Claude Code in the folder of the chat, with what the person allows there', async () => {
  const started = async (mode: string, more: Partial<BrainQuestion> = {}) => {
    const end = await setup(mode).ask('args', more)
    return JSON.parse((end as { answer: string }).answer) as { args: string[]; nested: string | null; key: string; cwd: string }
  }
  const { args, nested, key, cwd } = await started('workspace-write', { model: 'sonnet' })
  expect(args.join(' ')).toMatch(/--session-id \S+ --model sonnet --permission-mode acceptEdits$/)
  expect({ nested, key, cwd }).toEqual({ nested: null, key: 'k', cwd: tmpdir() })
  expect((await started('danger-full-access', { resume: 'abc' })).args.join(' ')).toMatch(/--resume abc --permission-mode bypassPermissions$/)
  expect((await started('read-only')).args.join(' ')).toMatch(/--permission-mode default --disallowedTools Write Edit NotebookEdit$/)
})

it('tells its steps, those of its helper below the call that started it, and what it used', async () => {
  const c = setup('workspace-write')
  expect(await c.ask('steps')).toEqual({ ok: true, answer: 'Done.', usage: { input: 5, output: 5, cached: 4 } })
  expect(c.sessions).toHaveLength(1)
  expect(c.steps.map(step => [step.kind, step.kind === 'said' ? '' : step.call, step.parent])).toEqual([
    ['call', 'c1', undefined], ['result', 'c1', undefined], ['call', 'c2', undefined], ['call', 'c3', 'c2'], ['result', 'c3', 'c2'], ['result', 'c2', undefined],
  ])
})

it('asks the person before a command, and takes no for an answer', async () => {
  const request = vi.fn().mockResolvedValueOnce('allowed-once').mockResolvedValueOnce('rejected')
  const c = setup('workspace-write', { approval: { request } })
  expect(await c.ask('curl')).toMatchObject({ answer: 'allow' })
  expect(request.mock.calls[0]![0]).toMatchObject({ toolName: 'Bash', callId: 'c1', reason: 'Claude Code wants to run: curl example.com' })
  expect(await c.ask('curl')).toMatchObject({ answer: 'deny' })
  expect(await setup('workspace-write').ask('curl')).toMatchObject({ answer: 'deny' })
})

it('its questions are the harness\'s own', async () => {
  const ask = vi.fn().mockResolvedValue({ answers: [{ id: '0', selected: ['Blue'] }] })
  expect(await setup('workspace-write', { userQuestions: { ask } }).ask('question')).toMatchObject({ answer: '{"Which?":"Blue"}' })
})

it('Stop ends the program', async () => {
  const stop = new AbortController()
  const c = setup('workspace-write')
  const end = c.ask('hang', { signal: stop.signal })
  await vi.waitFor(() => { expect(c.steps).toHaveLength(1) }, { timeout: 5000 })
  stop.abort()
  expect((await end).ok).toBe(false)
})

it('says what is wrong in words the person can act on', async () => {
  expect(await setup('workspace-write').ask('hi', { resume: 'gone' })).toMatchObject({ ok: false, lost: true })
  expect(await setup('workspace-write').ask('login')).toMatchObject({ ok: false, problem: expect.stringContaining('not signed in') })
  expect(await setup('workspace-write', {}, '/nowhere/claude').ask('hi')).toMatchObject({ ok: false, problem: expect.stringContaining('could not be started') })
})

it('names the models the program offers', async () => {
  expect(await setup('workspace-write').brain.models!()).toEqual([{ id: 'sonnet', name: 'Sonnet 5.6' }])
})
