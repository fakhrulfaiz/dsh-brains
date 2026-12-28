/** Provider `brain`: one model call is one question to one agent. */
import { LlmAdapter, LlmError, resolveRetryPolicy } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, LlmModelInfo, LlmProviderInfo, LlmResolvedModelInfo, RequestMessage, ResolvedRetryPolicy, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import { asked } from './messages.ts'
import { lastSession, SESSION, STEP } from './records.ts'
import type { Brain, BrainStep } from './types.ts'

export const PROVIDER = 'brain'
/** So large that DSH never shortens the chat for such an agent: the agent keeps, and shortens, its own history. */
const CONTEXT_WINDOW = 100_000_000
const TITLE_LENGTH = 60

const MODEL = /^brain\/((?:custom:)?[a-z0-9][a-z0-9-]*)(?:@(\S+))?$/

/** `brain/<id>` or `brain/<id>@<model>`. */
export const modelId = (brain: string, model?: string | null): string => `brain/${brain}${model == null ? '' : `@${model}`}`

export function parseModel(id: string): { brain: string; model?: string } | undefined {
  const match = MODEL.exec(id)
  return match === null ? undefined : { brain: match[1]!, ...(match[2] === undefined ? {} : { model: match[2] }) }
}

export class BrainAdapter extends LlmAdapter {
  constructor(private readonly brains: ReadonlyMap<string, Brain>, private readonly sessionOf: (id: SessionId) => Session | undefined) {
    super()
  }

  override providerInfo(provider: string): LlmProviderInfo {
    return { id: provider, name: 'Agents' }
  }

  /** Never twice by itself: the agent may already have changed files. */
  override providerRetryPolicy(): ResolvedRetryPolicy {
    return resolveRetryPolicy({ mode: 'normal', maxRetries: 0 }, 'cli-agents.retryPolicy')
  }

  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    const rows = await Promise.all([...this.brains.values()].map(async brain => [
      { provider, id: modelId(brain.id), name: brain.name },
      ...(await brain.models?.().catch(() => []) ?? []).map(model => ({ provider, id: modelId(brain.id, model.id), name: `${brain.name} (${model.name})` })),
    ]))
    return rows.flat()
  }

  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    const name = this.brains.get(parseModel(model)?.brain ?? '')?.name ?? model
    return Promise.resolve({ provider, id: model, name, context: { contextWindow: CONTEXT_WINDOW } })
  }

  async *stream(options: GenerateOptions): AsyncGenerator<StreamChunk> {
    const purpose = options.purpose as string | undefined
    if (purpose === 'session-title') return yield* saying(titleFrom(options.messages))
    if (purpose === 'compaction') throw new LlmError('This agent keeps its own history, so there is nothing to shorten', 'UNSUPPORTED_OPTION')
    const session = purpose !== undefined || options.sessionId === undefined ? undefined : this.sessionOf(options.sessionId)
    if (session === undefined) throw new LlmError('This agent answers chat messages only', 'UNSUPPORTED_OPTION')
    const wanted = parseModel(options.model)
    const brain = this.brains.get(wanted?.brain ?? '')
    if (wanted === undefined || brain === undefined) throw new LlmError(`"${options.model}" is not connected`, 'UNKNOWN_MODEL')

    const chat = String(session.id)
    const signal = options.signal ?? new AbortController().signal
    const isOwn = (message: RequestMessage): boolean =>
      message.role === 'assistant' && message.source.provider === PROVIDER && parseModel(message.source.model)?.brain === brain.id
    const known = lastSession(await session.readEvents(), brain.id, chat)
    const whole = asked(options.messages, undefined, isOwn)!
    const rest = known === undefined ? undefined : asked(options.messages, known.seen, isOwn)

    const ask = async (resume: string | undefined, { text, earlier, last }: typeof whole) => {
      if (last === '') throw new LlmError('There is no new message for the agent', 'INVALID_REQUEST')
      const steps = new Steps(step => { appendPluginRecord(session, STEP, { brain: brain.id, step }) })
      let kept: string | undefined
      try {
        const end = await brain.answer({
          chat, text, signal,
          ...(wanted.model === undefined ? {} : { model: wanted.model }),
          ...(earlier === '' ? {} : { earlier }),
          ...(resume === undefined ? {} : { resume }),
        }, {
          step: step => { steps.add(step) },
          session: (id) => {
            if (id === kept) return
            kept = id
            appendPluginRecord(session, SESSION, { brain: brain.id, chat, id, seen: last })
          },
        })
        steps.end(end.ok ? end.answer : undefined)
        return end
      } catch (error) {
        steps.end(undefined)
        throw error
      }
    }

    let end = await ask(rest === undefined ? undefined : known!.id, rest ?? whole)
    if (!end.ok && end.lost === true && rest !== undefined && !signal.aborted) end = await ask(undefined, whole)
    if (signal.aborted) throw new LlmError('Stopped', 'ABORTED')
    if (!end.ok) return yield { type: 'finish', reason: { kind: 'error', failure: { message: end.problem, code: 'BRAIN_FAILED' } } }
    yield* saying(end.answer, end.usage)
  }
}

/** Keeps each step at once, except words that may turn out to be the answer, which is the chat's own message. */
class Steps {
  private held: Extract<BrainStep, { kind: 'said' }> | undefined

  constructor(private readonly keep: (step: BrainStep) => void) {}

  add(step: BrainStep): void {
    this.end(undefined)
    if (step.kind === 'said' && step.parent === undefined) this.held = step
    else this.keep(step)
  }

  end(answer: string | undefined): void {
    const { held } = this
    this.held = undefined
    if (held !== undefined && held.text !== answer) this.keep(held)
  }
}

function* saying(text: string, usage?: { input: number; output: number; cached: number }): Generator<StreamChunk> {
  if (text !== '') {
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  }
  if (usage !== undefined) {
    yield { type: 'usage', usage: { inputTokens: usage.input, outputTokens: usage.output, totalTokens: usage.input + usage.cached + usage.output, ...(usage.cached === 0 ? {} : { cacheReadTokens: usage.cached }) } }
  }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

/** The harness asks for a title with the messages as JSON behind a line of instruction; a title it has already stays. */
function titleFrom(messages: readonly RequestMessage[]): string {
  const asked = messages.filter(message => message.role === 'user')
    .flatMap(message => message.content.flatMap(block => block.type === 'text' ? [block.text] : [])).join('\n')
  const { current, first } = titleInput(asked)
  if (current !== undefined) return current
  const line = first.replace(/\s+/g, ' ').trim()
  return line.length <= TITLE_LENGTH ? line || 'New chat' : `${line.slice(0, TITLE_LENGTH).replace(/\s\S*$/, '')}…`
}

function titleInput(asked: string): { current?: string; first: string } {
  try {
    const input = JSON.parse(asked.slice(asked.indexOf('\n') + 1)) as { currentTitle?: unknown; messages?: unknown } | unknown[]
    if (!Array.isArray(input) && typeof input.currentTitle === 'string') return { current: input.currentTitle, first: '' }
    const list = (Array.isArray(input) ? input : input.messages) as Array<{ text?: unknown } | string>
    const texts = list.map(item => typeof item === 'string' ? item : item.text).filter(text => typeof text === 'string')
    return { first: texts[0] ?? asked }
  } catch {
    return { first: asked }
  }
}
