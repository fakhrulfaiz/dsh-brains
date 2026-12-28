/**
 * What an agent is writing now, for the web page only. It goes beside the chat's session, never into it: a route under
 * `/api` that the page follows while a turn runs. The harness checks Host, Origin and sign-in, and lets the owner only through.
 */
export const LIVE_PATH = '/api/cli-agents/live'
/** Pieces come fast; they are joined for this long. */
const JOIN_MS = 40

/** `after`: the seq of the last record saved before these words. The page shows them until it has a later one. */
export interface LiveState {
  after: number
  text: string
}

/** `add` grows the text the page has for `after`; `text` replaces it. */
export type LiveMessage = { after: number; add: string } | { after: number; text: string }

export interface LiveWriter {
  show(state: LiveState): void
  /** Sends what is left. The page keeps it until the saved answer takes its place. */
  end(): void
}

interface Chat {
  state?: LiveState
  timer?: NodeJS.Timeout
  followers: Set<{ sent?: LiveState; send(message: LiveMessage): void }>
}

export interface Live {
  writer(chat: string): LiveWriter
  /** @returns stops following. */
  follow(chat: string, send: (message: LiveMessage) => void): () => void
}

export function createLive(): Live {
  const chats = new Map<string, Chat>()
  const chatOf = (id: string): Chat => {
    let chat = chats.get(id)
    if (chat === undefined) chats.set(id, chat = { followers: new Set() })
    return chat
  }
  const drop = (id: string, chat: Chat): void => {
    if (chat.state === undefined && chat.followers.size === 0 && chats.get(id) === chat) chats.delete(id)
  }
  const tell = (chat: Chat): void => {
    clearTimeout(chat.timer)
    chat.timer = undefined
    const { state } = chat
    if (state === undefined) return
    for (const follower of chat.followers) {
      const { sent } = follower
      if (sent?.after === state.after && sent.text === state.text) continue
      follower.sent = state
      follower.send(sent?.after === state.after && state.text.startsWith(sent.text)
        ? { after: state.after, add: state.text.slice(sent.text.length) }
        : state)
    }
  }
  return {
    writer(id) {
      return {
        show(state) {
          const chat = chatOf(id)
          chat.state = state
          chat.timer ??= setTimeout(() => { tell(chat) }, JOIN_MS)
        },
        end() {
          const chat = chats.get(id)
          if (chat === undefined) return
          tell(chat)
          chat.state = undefined
          drop(id, chat)
        },
      }
    },
    follow(id, send) {
      const chat = chatOf(id)
      const follower: { sent?: LiveState; send: typeof send } = { send }
      chat.followers.add(follower)
      if (chat.state !== undefined) {
        follower.sent = chat.state
        send(chat.state)
      }
      return () => {
        chat.followers.delete(follower)
        drop(id, chat)
      }
    },
  }
}

export interface LiveRoute {
  path: string
  methods: readonly 'GET'[]
  requestBody: 'buffered'
  fetch(request: Request): Promise<Response>
}

/** A stream of server-sent events that stays open while the page follows. `close` ends them all. */
export function liveRoute(live: Live): { route: LiveRoute; close(): void } {
  const open = new Set<() => void>()
  const fetch = async (request: Request): Promise<Response> => {
    const chat = new URL(request.url).searchParams.get('chat') ?? ''
    if (chat === '') return new Response('which chat?', { status: 400 })
    const encoder = new TextEncoder()
    let stop = (): void => {}
    const body = new ReadableStream<Uint8Array>({
      start(stream) {
        const off = live.follow(chat, (message) => { stream.enqueue(encoder.encode(`data: ${JSON.stringify(message)}\n\n`)) })
        stop = () => {
          if (!open.delete(stop)) return
          off()
          request.signal.removeEventListener('abort', stop)
          try { stream.close() } catch { /* The page left first. */ }
        }
        open.add(stop)
        // So that the answer starts at once.
        stream.enqueue(encoder.encode(': following\n\n'))
        request.signal.addEventListener('abort', stop)
        if (request.signal.aborted) stop()
      },
      cancel() { stop() },
    })
    return new Response(body, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' } })
  }
  return {
    route: { path: LIVE_PATH, methods: ['GET'], requestBody: 'buffered', fetch },
    close: () => { for (const stop of [...open]) stop() },
  }
}
