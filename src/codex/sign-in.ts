/**
 * Signing in with the program's own device sign-in: it gives a link to OpenAI and a code, the person types the code there,
 * and the program notices by itself and keeps the sign-in. Nothing of it is read or kept here, and the code is never logged.
 */
import { tmpdir } from 'node:os'
import type { Context } from '@deepseek-ai/cordis'
import { safeLink, type SignIn } from '../agent.ts'
import { object, text } from '../json.ts'
import { SetupError } from '../setup.ts'
import { connect, type CodexConfig, type Server } from './program.ts'

export interface Waits {
  /** For the link and code. */
  link: number
  /** For the whole sign-in. */
  whole: number
}

const WAITS: Waits = { link: 30_000, whole: 15 * 60_000 }
const HOSTS = ['openai.com', 'chatgpt.com']

/** @returns the link when it is a page of OpenAI's, else undefined. */
export const signInLink = (value: string): string | undefined => safeLink(value, HOSTS)

interface Running {
  abort: AbortController
  server?: Server
  loginId?: string
  url?: string
  code?: string
}

export function createSignIn(ctx: Context, config: () => Promise<CodexConfig>, signedIn: () => Promise<boolean>, waits: Waits = WAITS): SignIn {
  let running: Running | undefined
  let starting: Promise<void> | undefined
  let problem: string | undefined

  async function finish(one: Running, server: Server, completed: Promise<boolean>): Promise<void> {
    const timer = setTimeout(() => { one.abort.abort() }, waits.whole)
    const isIn = await Promise.race([completed, server.closed.then(() => false)])
    clearTimeout(timer)
    await server.end()
    // Cancelled meanwhile.
    if (running !== one) return
    const outcome = isIn && await signedIn() ? undefined : one.abort.signal.aborted ? 'expired' : 'failed'
    if (running !== one) return
    running = undefined
    problem = outcome
  }

  async function begin(): Promise<void> {
    problem = undefined
    const one: Running = { abort: new AbortController() }
    running = one
    const settings = await config()
    if (running !== one) return
    let done: (isIn: boolean) => void = () => {}
    const completed = new Promise<boolean>((resolve) => { done = resolve })
    const server = connect(ctx, settings, tmpdir(), one.abort.signal, (method, params, id) => {
      if (id !== undefined) server.reply(id, undefined)
      else if (method === 'account/login/completed') done(params['success'] === true)
    })
    one.server = server
    let url: string | undefined
    let code = ''
    try {
      await server.hello()
      const login = object(await server.ask('account/login/start', { type: 'chatgptDeviceCode' }, waits.link))
      one.loginId = text(login['loginId'])
      url = signInLink(text(login['verificationUrl']))
      code = text(login['userCode'])
    } catch {
      // Said below.
    }
    if (running !== one) return
    if (url === undefined || !/^[A-Za-z0-9-]{4,20}$/.test(code)) {
      running = undefined
      one.abort.abort()
      await server.over
      problem = 'no-link'
      throw new SetupError(400, 'Codex showed no sign-in link.', 'no-link')
    }
    one.url = url
    one.code = code
    void finish(one, server, completed)
  }

  return {
    view() {
      if (running?.url !== undefined) return { url: running.url, showCode: running.code! }
      return problem === undefined ? undefined : { problem }
    },
    /** One at a time: while one runs, its code stays. */
    start() {
      if (running?.url !== undefined) return Promise.resolve()
      starting ??= begin().finally(() => { starting = undefined })
      return starting
    },
    async cancel() {
      const one = running
      running = undefined
      problem = undefined
      if (one?.server === undefined) return
      if (one.loginId !== undefined) await one.server.ask('account/login/cancel', { loginId: one.loginId }, 2_000).catch(() => undefined)
      one.abort.abort()
      await one.server.over
    },
  }
}
