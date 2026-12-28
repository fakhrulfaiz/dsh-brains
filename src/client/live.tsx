/**
 * The words an agent is writing now, at the bottom of its turn. They are not in the chat's session: the server sends them
 * beside it (`../live.ts`). One hidden node per chat knows where they belong and when saved records take their place.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { ConversationLocation, ConversationMatch, ConversationNodeDefinitionInput, ConversationViewNode } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { MarkdownText } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { LiveMessage } from '../live.ts'

export const KIND = 'brain-live'
const STEP = 'plugin:brains/step'
const SESSION = 'plugin:brains/session'

export interface LiveNode {
  /** The last saved record of this answer: only words written after it are shown. */
  after: number
  /** The answer is there as the chat's own message. */
  answered: boolean
  location: ConversationLocation
}

const hasWords = (event: ConversationMatch['event']): boolean => {
  if (event.type === 'assistant/message') return true
  const chunk = (event.data as { chunk?: { type?: string; text?: string } }).chunk
  return chunk?.type === 'text-delta' && chunk.text !== ''
}

/** Another record of the answer that is running, seen by the node. */
function step(state: LiveNode | undefined, match: ConversationMatch): LiveNode {
  const { event, location } = match
  const type: string = event.type
  if (type === SESSION) return { after: event.seq, answered: false, location }
  const now = state!
  if (type === STEP) return (event.data as { step?: { parent?: string } }).step?.parent === undefined ? { ...now, after: event.seq, location } : now
  // The end of a later turn, answered by another model, is not this one's.
  if (type === 'turn/end') return turnOf(location) === turnOf(now.location) ? { ...now, location } : now
  return !now.answered && hasWords(event) ? { ...now, answered: true } : now
}

const turnOf = (location: ConversationLocation): number | undefined => location.kind === 'turn' || location.kind === 'step' ? location.turn.turn : undefined

const isOpen = (location: ConversationLocation): boolean => (location.kind === 'turn' || location.kind === 'step') && location.turn.status !== 'closed'

export const liveNode: ConversationNodeDefinitionInput<LiveNode> = {
  kind: KIND,
  target: 'chat',
  match: {
    [SESSION]: () => ({ id: 'live', role: 'start' }),
    [STEP]: () => ({ id: 'live', role: 'update' }),
    'assistant/live-chunk': () => ({ id: 'live', role: 'update' }),
    'assistant/message': () => ({ id: 'live', role: 'update' }),
    'turn/end': () => ({ id: 'live', role: 'update' }),
  },
  start: (_context, match) => step(undefined, match),
  update: (context, match) => step(context.state, match),
  publication: match => match.event.type === 'assistant/live-chunk' ? 'animation-frame' : 'immediate',
  buildViewNode: (context) => {
    const state = context.state
    if (state === undefined) return null
    const { after, answered, location } = state
    return {
      key: context.key, kind: KIND, id: context.id, target: 'chat', location,
      // Just below the last record.
      anchorSeq: after + 0.01,
      visibility: isOpen(location) && !answered ? 'visible' : 'hidden',
      data: { after, isWriting: isOpen(location) && !answered },
    } as ConversationViewNode
  },
}

/** What the server says of one chat, kept while a row follows it. */
interface Follow {
  /** By `after`: the words for the newest record stay until the page has a newer one. */
  texts: ReadonlyMap<number, string>
  listeners: Set<() => void>
  close(): void
}

const follows = new Map<string, Follow>()

function follow(chat: string, changed: () => void): () => void {
  let found = follows.get(chat)
  if (found === undefined) {
    const source = new EventSource(new URL(`api/cli-agents/live?chat=${encodeURIComponent(chat)}`, document.baseURI).href)
    const added: Follow = { texts: new Map(), listeners: new Set(), close: () => { source.close(); follows.delete(chat) } }
    source.onmessage = (event: MessageEvent<string>) => {
      const message = JSON.parse(event.data) as LiveMessage
      const texts = new Map([...added.texts].slice(-2))
      texts.set(message.after, 'add' in message ? (texts.get(message.after) ?? '') + message.add : message.text)
      added.texts = texts
      for (const listener of added.listeners) listener()
    }
    follows.set(chat, found = added)
  }
  const state = found
  state.listeners.add(changed)
  return () => {
    state.listeners.delete(changed)
    if (state.listeners.size === 0) state.close()
  }
}

type Label = 'copy' | 'copied' | 'codeBlock.title' | 'codeBlock.wrap' | 'codeBlock.unwrap' | 'markdown.footnotes'

interface LiveWordsProps {
  node: { data: { after: number; isWriting: boolean } }
  sessionId: string
  t(key: Label): string
}

/** Looks as the harness's own assistant row does, so that nothing moves when the saved row takes its place. */
function LiveWords({ node, sessionId, t }: LiveWordsProps): ReactNode {
  const { after, isWriting } = node.data
  const [, setRound] = useState(0)
  useEffect(() => isWriting ? follow(sessionId, () => { setRound(round => round + 1) }) : undefined, [sessionId, isWriting])
  const labels = useMemo(() => ({
    code: { copyLabel: t('copy'), copiedLabel: t('copied'), toolbarLabels: { codeLabel: t('codeBlock.title'), wrapLabel: t('codeBlock.wrap'), unwrapLabel: t('codeBlock.unwrap') } },
    footnotes: t('markdown.footnotes'),
  }), [t])
  const text = isWriting ? follows.get(sessionId)?.texts.get(after) ?? '' : ''
  if (text.trim() === '') return null
  return (
    <div data-cli-agents-live style={{ paddingTop: 8, fontSize: 'var(--dsh-content-font-size, 14px)', lineHeight: 'calc(24px + var(--dsh-content-font-delta, 0px))', color: 'var(--dsw-alias-label-primary)' }}>
      <MarkdownText text={text} streaming labels={labels} />
    </div>
  )
}

/** A row with nothing in it takes no room. */
const CSS = `[data-chat-flow-kind="${KIND}"]:not(:has([data-cli-agents-live])) { display: none }`

export function liveWords(ctx: Context): void {
  ctx.uiConversation.events.register(liveNode)
  ctx.inject(['slots'] as never[], (child) => {
    const { slots } = child as unknown as {
      slots: { inject(name: string, work: () => unknown): () => void; register(seat: object, view: unknown): unknown }
    }
    child.effect(() => {
      const style = document.createElement('style')
      style.textContent = CSS
      document.head.append(style)
      return () => { style.remove() }
    })
    child.effect(() => slots.inject('conversation.chat.node', () => slots.register({ name: 'conversation.chat.node', key: KIND, locale: 'chat' }, LiveWords)))
  })
}
