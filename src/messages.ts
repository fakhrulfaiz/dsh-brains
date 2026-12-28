/** What of a conversation goes to a brain: the words of the person and of whoever answered, never prompts, tools or notes of the harness. */
import type { ImageBlock, RequestMessage } from '@deepseek-ai/dsh-llm'

/** Messages somebody wrote or something brought: a person, a schedule, another agent, a webhook. The rest is context that the harness adds. */
const WRITTEN = new Set([
  'user', 'schedule', 'agent-message', 'subagent-settled', 'team-message', 'webhook', 'im', 'goal', 'session-auto-resume', 'user-question-reply', 'action-cards',
])
/** A block that a host added for its own model (Agentry marks them so). */
const NOTE_FLAG = 'agentryNote'
export const EARLIER_LIMIT = 20_000
const CUT = '[The start is left out.]\n\n'

export interface Asked {
  text: string
  earlier: string
  /** The last message of the person, to know next time where the brain left off. */
  last: string
  /** The pictures that came with `text`. In `earlier` a picture is only named. */
  images: ImageBlock[]
}

const isWritten = (message: RequestMessage): boolean =>
  message.role === 'user' && message.source !== undefined && WRITTEN.has(message.source.kind)

/** @param picture what stands where a picture was. */
const textOf = (message: RequestMessage, picture?: string): string => message.content
  .flatMap(block => block.type === 'text' && (block as unknown as Record<string, unknown>)[NOTE_FLAG] !== true ? [block.text]
    : block.type === 'image' && picture !== undefined ? [picture] : [])
  .join('\n\n').trim()

const imagesOf = (message: RequestMessage): ImageBlock[] => message.content.flatMap(block => block.type === 'image' ? [block] : [])

const unknownSince = (messages: readonly RequestMessage[]): RequestMessage[] =>
  messages.slice(messages.findLastIndex(message => message.role === 'assistant') + 1)
    .filter(message => message.role === 'user' && message.source?.kind !== 'system-prompt' && textOf(message, '[picture]') !== '')

/**
 * @param seen the last message this brain got; undefined: it knows nothing.
 * @param isOwn whether a reply was this brain's.
 * @returns undefined when `seen` is not in the conversation any more: the brain remembers what was taken out.
 */
export function asked(messages: readonly RequestMessage[], seen: string | undefined, isOwn: (message: RequestMessage) => boolean): Asked | undefined {
  const at = seen === undefined ? -1 : messages.findIndex(message => String(message.id) === seen)
  if (seen !== undefined && at < 0) return undefined
  const since = messages.slice(at + 1)
    .filter(message => isWritten(message) || (message.role === 'assistant' && !(seen !== undefined && isOwn(message))))
  // What the person wrote after the last reply is the question; the rest was said before.
  const from = since.findLastIndex(message => message.role === 'assistant') + 1
  // A plugin nobody knew here may wake the agent too: then what came after the last reply is the message.
  const fresh = since.length > from ? since.slice(from) : unknownSince(messages.slice(at + 1))
  const before = since.slice(0, from).flatMap((message) => {
    const text = textOf(message, '[picture]')
    return text === '' ? [] : [`${message.role === 'assistant' ? 'Assistant' : 'User'}: ${text}`]
  }).join('\n\n')
  return {
    text: fresh.map(message => textOf(message)).filter(text => text !== '').join('\n\n'),
    earlier: before.length <= EARLIER_LIMIT ? before : CUT + before.slice(-EARLIER_LIMIT),
    last: String(fresh.at(-1)?.id ?? ''),
    images: fresh.flatMap(imagesOf),
  }
}
