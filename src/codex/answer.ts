/** One question to Codex: one app-server, one thread, one turn. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-working-directory'
import { object, text, type Json } from '../json.ts'
import type { BrainEnd, BrainOut, BrainQuestion, BrainUsage } from '../types.ts'
import { accessOf, decide } from './permission.ts'
import { connect, hasKey, KEY_NAME, PROVIDER, Refused, type CodexConfig, type Server } from './program.ts'
import { commandOf, CodexSteps } from './steps.ts'

/** After Stop the program has this long to end the turn itself. */
const STOP_MS = 3_000
/** Starting a thread also starts the person's MCP servers. */
const THREAD_MS = 90_000
const GONE = /no rollout found|thread not found|session not found|invalid (?:session|thread) id|failed to (?:load|read) rollout|no longer configured/i
const SIGNED_OUT = /sign in again|log out and|could not be refreshed|401 unauthorized|not logged in/i

const NOT_SIGNED_IN = 'Codex is not signed in. Sign in under Settings > CLI agents, or run `codex login` on this computer, then try again.'

export async function answer(ctx: Context, config: CodexConfig, question: BrainQuestion, out: BrainOut): Promise<BrainEnd> {
  const agent = ctx.agents.get(question.chat as SessionId)
  if (agent === undefined) return { ok: false, problem: 'This chat is not open.' }
  if (question.signal.aborted) return { ok: false, problem: 'Codex was stopped.' }
  const cwd = ctx.get('workingDirectory')?.get(agent.session) ?? agent.session.header.cwd ?? process.cwd()
  const access = accessOf(ctx, agent)
  const model = question.model ?? config.model

  const steps = new CodexSteps(step => { out.step(step) })
  const open = new Map<unknown, AbortController>()
  const kill = new AbortController()
  let thread = ''
  let turn = ''
  let done: (turn: Json | undefined) => void = () => {}
  const finished = new Promise<Json | undefined>((resolve) => { done = resolve })
  let final = ''
  let last = ''
  let first: Json | undefined
  let total: Json | undefined

  const hear = (method: string, params: Json, id?: unknown): void => {
    if (id !== undefined) { void reply(method, params, id); return }
    if (method === 'serverRequest/resolved') { open.get(params['requestId'])?.abort(); open.delete(params['requestId']); return }
    // Helpers of Codex have threads of their own.
    if (params['threadId'] !== thread) return
    if (method === 'turn/started') { turn = text(object(params['turn'])['id']); if (question.signal.aborted) interrupt() }
    else if (method === 'turn/completed') done(object(params['turn']))
    else if (method === 'item/agentMessage/delta') out.words?.(text(params['delta']))
    else if (method === 'turn/plan/updated') steps.plan(params['plan'])
    else if (method === 'item/started' || method === 'item/completed') {
      const item = object(params['item'])
      if (method === 'item/completed' && item['type'] === 'agentMessage') {
        last = text(item['text'])
        if (item['phase'] === 'final_answer') final = last
      }
      steps.read(item, method === 'item/completed')
    } else if (method === 'thread/tokenUsage/updated' && params['turnId'] === turn) {
      total = object(object(params['tokenUsage'])['total'])
      first ??= difference(total, object(object(params['tokenUsage'])['last']))
    }
  }

  const server: Server = connect(ctx, config, cwd, kill.signal, hear)

  /** Every request gets an answer, unless the program took it back. */
  async function reply(method: string, params: Json, id: unknown): Promise<void> {
    const asked = new AbortController()
    open.set(id, asked)
    const result = await decide({
      ctx, agent: agent!, access, signal: AbortSignal.any([asked.signal, question.signal]),
      command: commandOf, files: item => steps.files(item), isShown: item => steps.has(item),
    }, method, params).catch(() => undefined)
    if (open.delete(id)) server.reply(id, result)
  }

  let timer: NodeJS.Timeout | undefined
  function interrupt(): void {
    timer ??= setTimeout(() => { kill.abort() }, STOP_MS)
    if (turn !== '') void server.ask('turn/interrupt', { threadId: thread, turnId: turn }).catch(() => undefined)
  }
  const stop = (): void => { if (thread === '') kill.abort(); else interrupt() }
  question.signal.addEventListener('abort', stop)
  void server.closed.then(() => { done(undefined) })

  let ended: Json | undefined
  let problem: unknown
  try {
    await server.hello()
    const account = await server.ask('account/read', { refreshToken: false })
    if (account['requiresOpenaiAuth'] === true && account['account'] == null) return { ok: false, problem: NOT_SIGNED_IN }
    const settings = {
      cwd, ...access.thread,
      ...(model === undefined ? {} : { model }),
      ...(hasKey(config) ? { modelProvider: PROVIDER, config: await withoutKey(server) } : {}),
    }
    const started = question.resume === undefined
      ? await server.ask('thread/start', settings, THREAD_MS)
      : await server.ask('thread/resume', { threadId: question.resume, excludeTurns: true, ...settings }, THREAD_MS)
    thread = text(object(started['thread'])['id'])
    if (thread === '') return { ok: false, problem: 'Codex did not start a session.' }
    out.session(thread)
    if (question.signal.aborted) return { ok: false, problem: 'Codex was stopped.' }
    const task = question.earlier === undefined ? question.text : `<earlier-in-this-chat>\n${question.earlier}\n</earlier-in-this-chat>\n\n${question.text}`
    const reply = await server.ask('turn/start', {
      threadId: thread, cwd, ...access.turn, ...(model === undefined ? {} : { model }),
      input: [
        ...(task === '' ? [] : [{ type: 'text', text: task, text_elements: [] }]),
        ...(question.images ?? []).map(image => ({ type: 'image', url: `data:${image.mediaType};base64,${image.data}` })),
      ],
    }, THREAD_MS)
    if (turn === '') {
      turn = text(object(reply['turn'])['id'])
      if (question.signal.aborted) interrupt()
    }
    ended = await finished
  } catch (error) {
    problem = error
  } finally {
    question.signal.removeEventListener('abort', stop)
    clearTimeout(timer)
    for (const asked of open.values()) asked.abort()
    open.clear()
    await server.end()
  }

  if (question.signal.aborted) return { ok: false, problem: 'Codex was stopped.' }
  if (ended !== undefined && ended['status'] === 'completed') {
    const usage = usageOf(first, total)
    return { ok: true, answer: final || last, ...(usage === undefined ? {} : { usage }) }
  }
  const { started, code } = await server.over
  if (!started || code === 127) return { ok: false, problem: `Codex could not be started ("${config.command ?? 'codex'}"). Install it on this computer: npm install -g @openai/codex` }
  const error = object(ended?.['error'])
  const said = text(error['message']) || (problem instanceof Error ? problem.message : '') || server.stderr().trim()
  if (question.resume !== undefined && thread === '' && problem instanceof Refused && GONE.test(said)) return { ok: false, problem: 'The earlier session of Codex is gone.', lost: true }
  const info = error['codexErrorInfo']
  if (info === 'usageLimitExceeded' || /usage limit/i.test(said)) return { ok: false, problem: `The usage limit of your Codex account was reached. ${said.slice(0, 300)}`.trim() }
  if (info === 'unauthorized' || JSON.stringify(info ?? '').includes('401') || SIGNED_OUT.test(said)) {
    return { ok: false, problem: hasKey(config) ? 'The API key for Codex was refused. Check it under Settings > CLI agents.' : NOT_SIGNED_IN }
  }
  return { ok: false, problem: said === '' ? 'Codex stopped before it finished.' : `Codex stopped: ${said.slice(0, 500)}` }
}

/** The commands Codex runs must not see the key; what the person keeps from them stays kept too. */
async function withoutKey(server: Server): Promise<Json> {
  const read = await server.ask('config/read', { includeLayers: false }).catch((): Json => ({}))
  const own = object(object(read['config'])['shell_environment_policy'])['exclude']
  return { 'shell_environment_policy.exclude': [...(Array.isArray(own) ? own.map(String) : []), KEY_NAME] }
}

const count = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
const PARTS = ['inputTokens', 'cachedInputTokens', 'outputTokens'] as const
const difference = (from: Json, less: Json): Json => Object.fromEntries(PARTS.map(part => [part, count(from[part]) - count(less[part])]))

/** The program counts over the whole thread, so this turn is what was added to what there was before it. */
function usageOf(before: Json | undefined, total: Json | undefined): BrainUsage | undefined {
  if (before === undefined || total === undefined) return undefined
  const used = difference(total, before)
  const cached = count(used['cachedInputTokens'])
  const usage = { input: Math.max(0, count(used['inputTokens']) - cached), output: count(used['outputTokens']), cached }
  return usage.input + usage.output + usage.cached > 0 ? usage : undefined
}
