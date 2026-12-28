/** The Claude Code connector with a pretend `claude` program, started as a real process. */
import { tmpdir } from 'node:os'
import { expect, it, vi } from 'vitest'
import type { BrainQuestion } from '../src/index.ts'
import { setup } from './pretend.ts'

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

it('sends the pictures as Claude takes them, in front of the words', async () => {
  const image = { mediaType: 'image/png', data: 'cmVk' }
  const sent = async (text: string) => JSON.parse((await setup('workspace-write').ask(text, { images: [image] }) as { answer: string }).answer) as unknown
  const block = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'cmVk' } }
  expect(await sent('What is it?')).toEqual([block, { type: 'text', text: 'What is it?' }])
  expect(await sent('')).toEqual([block])
})
