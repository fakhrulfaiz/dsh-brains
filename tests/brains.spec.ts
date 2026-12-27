/** The plugin on DSH's real loop, with brains that do what the test says. */
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { createUserMessage, LlmAdapter, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session'
import { pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import { expect, it } from 'vitest'
import * as plugin from '../src/index.ts'
import { modelId, SESSION, STEP, type Brain, type BrainEnd, type BrainOut, type BrainQuestion } from '../src/index.ts'
import { lastSession } from '../src/records.ts'

/** Another model in the same chat, as DeepSeek would be. */
class Other extends LlmAdapter {
  readonly got: GenerateOptions[] = []
  async *stream(options: GenerateOptions): AsyncGenerator<StreamChunk> {
    this.got.push(options)
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'The sky is blue.' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

type Act = (question: BrainQuestion, out: BrainOut) => Promise<BrainEnd>

async function chat(...acts: Act[]) {
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(plugin)
  const asked: BrainQuestion[] = []
  const brain: Brain = { id: 'claude-code', name: 'Claude Code', answer: (question, out) => { asked.push(question); return acts.shift()!(question, out) } }
  ctx.brains.register(brain)
  const other = new Other()
  ctx.llm.registerAdapter(['other'], other)
  const loop = await mountAgentLoopTestHarness(ctx)
  const agent = await loop.create('chat-1' as SessionId, { provider: 'brain', model: modelId('claude-code', 'sonnet') })
  const say = (text: string) => { agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })) }
  const wake = async (kind: string, text: string) => { const done = idle(ctx, agent); agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind } as never })); await done }
  return { ctx, agent, asked, other, say, wake, idle: () => idle(ctx, agent), send: async (text: string) => { const done = idle(ctx, agent); say(text); await done } }
}

const idle = (ctx: Context, agent: Agent): Promise<void> => new Promise((resolve) => {
  const off = ctx.on('agent/status', ({ agent: which, status }) => { if (which === agent && status === 'idle') { off(); resolve() } })
})

const words = (event: SessionEvent): string => (event.data as { message: { content: Array<{ text?: string }> } }).message.content.map(block => block.text ?? '').join('')
/** The chat as saved, one line for each thing that counts here. */
const saved = async (agent: Agent): Promise<string[]> => (await agent.session.readEvents()).flatMap((event) => {
  const record = pluginRecordOf(event)
  if (record?.type === STEP) { const { step } = record.data as plugin.StepRecord; return [`${step.kind} ${step.kind === 'call' ? step.name : step.kind === 'said' ? step.text : step.output}`] }
  if (event.type === 'assistant/message') return [`answer ${words(event)}${(event.data as { interrupted?: boolean }).interrupted ? ' (stopped)' : ''}`]
  if (event.type === 'turn/end') return [`end ${(event.data as { reason: { kind: string } }).reason.kind}`]
  return []
})

const answers = (answer: string, session = 'native-1'): Act => async (_question, out) => { out.session(session); return { ok: true, answer } }

it('saves what the agent did while it works, and its answer once, as the reply of the chat', async () => {
  let during: string[] = []
  const c = await chat(async (_question, out) => {
    out.session('native-1')
    out.step({ kind: 'said', id: 's1', text: 'I look first.', at: 1 })
    out.step({ kind: 'call', id: 's2', call: 'c1', name: 'Bash', input: '{"command":"ls"}', at: 2 })
    out.step({ kind: 'result', id: 's3', call: 'c1', output: 'a.txt', at: 3 })
    out.step({ kind: 'said', id: 's4', text: 'One file.', at: 4 })
    during = await saved(c.agent)
    return { ok: true, answer: 'One file.' }
  })
  await c.send('What is here?')
  expect(during).toEqual(['said I look first.', 'call Bash', 'result a.txt'])
  expect(await saved(c.agent)).toEqual([...during, 'answer One file.', 'end completed'])
  expect(c.asked[0]).toMatchObject({ chat: 'chat-1', text: 'What is here?', model: 'sonnet' })
  expect(c.asked[0]!.resume).toBeUndefined()
  expect(c.asked[0]!.earlier).toBeUndefined()
})

it('goes on in its private session, and hears what was said while another model answered', async () => {
  const c = await chat(answers('Hello.'), answers('Fine.'), answers('Blue, I heard.'))
  await c.send('Hi')
  await c.send('How are you?')
  expect(c.asked[1]).toMatchObject({ text: 'How are you?', resume: 'native-1' })
  expect(c.asked[1]!.earlier).toBeUndefined()

  c.agent.model.select({ provider: 'other', model: 'deepseek' })
  await c.send('What colour is the sky?')
  const heard = JSON.stringify(c.other.got.at(-1)!.messages)
  expect(heard).toContain('Hello.')
  expect(heard).toContain('Fine.')

  c.agent.model.select({ provider: 'brain', model: modelId('claude-code') })
  await c.send('What did it say?')
  expect(c.asked[2]).toMatchObject({ text: 'What did it say?', resume: 'native-1', earlier: 'User: What colour is the sky?\n\nAssistant: The sky is blue.' })
})

it('answers whatever woke the agent: a helper that finished, or something of a plugin it does not know', async () => {
  const c = await chat(answers('Hello.'), answers('It is papaya.'), answers('Seen.'))
  await c.send('Hi')
  await c.wake('subagent-settled', 'Background subagent papaya finished: papaya')
  expect(c.asked[1]).toMatchObject({ text: 'Background subagent papaya finished: papaya', resume: 'native-1' })
  await c.wake('door-bell', 'Somebody rang.')
  expect(c.asked[2]).toMatchObject({ text: 'Somebody rang.', resume: 'native-1' })
})

it('asks again with the whole conversation when the private session is gone', async () => {
  const c = await chat(answers('Hello.'), async () => ({ ok: false, problem: 'gone', lost: true }), answers('Again.', 'native-2'), answers('Yes.', 'native-2'))
  await c.send('Hi')
  await c.send('Still there?')
  expect(c.asked[2]).toMatchObject({ text: 'Still there?', earlier: 'User: Hi\n\nAssistant: Hello.' })
  expect(c.asked[2]!.resume).toBeUndefined()
  await c.send('Good?')
  expect(c.asked[3]).toMatchObject({ text: 'Good?', resume: 'native-2' })
})

it('Stop waits until the agent is gone, keeps what it did, and the next message goes on', async () => {
  let isGone = false
  const c = await chat(async ({ signal }, out) => {
    out.session('native-1')
    out.step({ kind: 'said', id: 's1', text: 'I start.', at: 1 })
    started()
    await new Promise<void>((resolve) => { signal.addEventListener('abort', () => setTimeout(resolve, 50)) })
    isGone = true
    return { ok: false, problem: 'stopped' }
  }, answers('Back.'))
  let started!: () => void
  const running = new Promise<void>((resolve) => { started = resolve })
  const done = c.idle()
  c.say('Do it')
  await running
  c.agent.cancel({ kind: 'user' })
  await done
  expect(isGone).toBe(true)
  expect(await saved(c.agent)).toEqual(['said I start.', 'end aborted'])
  await c.send('Go on')
  expect(c.asked[1]).toMatchObject({ text: 'Go on', resume: 'native-1' })
})

it('never asks twice when the agent fails, and says why', async () => {
  const c = await chat(async () => ({ ok: false, problem: 'Claude Code is not signed in.' }))
  await c.send('Hi')
  expect(c.asked).toHaveLength(1)
  expect(JSON.stringify((await c.agent.session.readEvents()).at(-1)!.data)).toContain('Claude Code is not signed in.')
})

it('a fork does not go on in the private session of the chat it came from', async () => {
  const c = await chat(answers('Hello.'))
  await c.send('Hi')
  const events = await c.agent.session.readEvents()
  expect(events.filter(event => pluginRecordOf(event)?.type === SESSION)).toHaveLength(1)
  expect(lastSession(events, 'claude-code', 'chat-1')?.id).toBe('native-1')
  expect(lastSession(events, 'claude-code', 'chat-2')).toBeUndefined()
  expect(lastSession(events, 'codex', 'chat-1')).toBeUndefined()
})

it('a default brain steps aside for the one a host brings, whichever comes first', async () => {
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(plugin)
  const brain = (name: string): Brain => ({ id: 'claude-code', name, answer: async () => ({ ok: true, answer: '' }) })
  const names = async () => (await ctx.llm.listModels('brain')).map(model => model.name)
  const off = ctx.brains.register(brain('default'), { isDefault: true })
  const offHost = ctx.brains.register(brain('host'))
  off()
  expect(await names()).toEqual(['host'])
  ctx.brains.register(brain('late'), { isDefault: true })
  expect(await names()).toEqual(['host'])
  offHost()
  expect(await names()).toEqual([])
})

it('a title is the first words of the person, and one that exists stays', async () => {
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(plugin)
  const title = async (asked: string) => {
    let said = ''
    const message = createUserMessage({ content: [{ type: 'text', text: asked }], source: { kind: 'user' } })
    for await (const chunk of ctx.llm.stream({ provider: 'brain', model: 'brain/claude-code', messages: [message], purpose: 'session-title' } as never)) if (chunk.type === 'text-delta') said += chunk.text
    return said
  }
  expect(await title('Generate the session title from this JSON array of human messages:\n[{"seq":1,"text":"Fix  the sum"}]')).toBe('Fix the sum')
  expect(await title('Update the session title from this JSON object:\n{"currentTitle":"Sum","messages":[{"seq":1,"text":"Fix"}]}')).toBe('Sum')
})
