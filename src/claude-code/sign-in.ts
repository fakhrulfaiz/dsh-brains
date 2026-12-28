/**
 * Signing in with the program's own `claude auth login`: it shows a link to a page, that page gives a code,
 * and the code goes to the program. Claude's sign-in is never read or kept here, and the code is never logged.
 */
import { tmpdir } from 'node:os'
import type { Context } from '@deepseek-ai/cordis'
import { SetupError } from '../setup.ts'
import { spawn, type ClaudeConfig } from './program.ts'

export interface Waits {
  /** For the link, after the program started. */
  link: number
  /** For the program to take the code. */
  code: number
  /** For the whole sign-in. */
  whole: number
}

const WAITS: Waits = { link: 30_000, code: 60_000, whole: 10 * 60_000 }
const OUTPUT_LENGTH = 32_000
/** Colours and clickable-link codes of a terminal. */
const ESCAPES = /\u001b(?:\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\[[0-9;?]*[ -/]*[@-~])/g
const HOSTS = /(?:^|\.)(?:claude\.ai|claude\.com|anthropic\.com)$/
const INCOMPLETE = /look like the full code/gi

/** @returns the link when it is a page of Anthropic's, else undefined. */
export function signInLink(value: string): string | undefined {
  const url = URL.parse(value)
  return url !== null && url.protocol === 'https:' && url.username === '' && url.password === '' && url.port === '' && HOSTS.test(url.hostname) ? url.href : undefined
}

interface Running {
  abort: AbortController
  url?: string
  /** `code` waits for its end and says what came of it. */
  answering?: boolean
  /** What it printed, without terminal codes. */
  printed: string
  heard: Set<() => void>
  /** Its exit code once nothing of it runs any more; null: stopped or never started. */
  over: Promise<number | null>
  send(line: string): void
}

export function createSignIn(ctx: Context, config: () => Promise<ClaudeConfig>, signedIn: () => Promise<boolean>, waits: Waits = WAITS) {
  let running: Running | undefined
  let starting: Promise<void> | undefined
  let problem: string | undefined
  /** Counts cancels, so a start that was waiting notices one. */
  let cancels = 0

  const fail = (code: string, message: string): never => {
    problem = code
    throw new SetupError(400, message, code)
  }

  /** Waits until `done` says something, looking again whenever the program prints or ends. */
  function until<T>(one: Running, done: (code: number | null | undefined) => T | undefined, ms: number): Promise<T | undefined> {
    return new Promise((resolve) => {
      const finish = (value: T | undefined): void => {
        clearTimeout(timer)
        one.heard.delete(look)
        resolve(value)
      }
      const look = (): void => { const value = done(undefined); if (value !== undefined) finish(value) }
      const timer = setTimeout(() => { finish(undefined) }, ms)
      one.heard.add(look)
      void one.over.then((code) => { finish(done(code)) })
      look()
    })
  }

  async function launch(): Promise<Running> {
    const abort = new AbortController()
    const before = cancels
    const settings = await config()
    if (before !== cancels) abort.abort()
    const timer = setTimeout(() => { abort.abort() }, waits.whole)
    // `BROWSER=true` makes the program open nothing and ask for the code of the page, which works from any computer.
    const child = spawn(ctx, settings, ['auth', 'login', '--claudeai'], tmpdir(), abort.signal, { BROWSER: 'true' })
    const one: Running = {
      abort, printed: '', heard: new Set(),
      over: child.done.then(({ exitCode }) => exitCode, () => null).finally(() => { clearTimeout(timer) }),
      send: (line) => { if (child.stdin!.writable) child.stdin!.write(`${line}\n`) },
    }
    child.stdin!.on('error', () => undefined)
    let raw = ''
    const read = (part: string): void => {
      raw = (raw + part).slice(-OUTPUT_LENGTH)
      one.printed = raw.replace(ESCAPES, '')
      for (const look of [...one.heard]) look()
    }
    for (const stream of [child.stdout!, child.stderr!]) stream.setEncoding('utf8').on('error', () => undefined).on('data', read)
    return one
  }

  /** The program ended on its own: it signed in, or it did not. */
  async function ended(one: Running, code: number | null): Promise<void> {
    if (running !== one || one.answering === true) return
    running = undefined
    if (code === 0 && await signedIn()) problem = undefined
    else problem = one.abort.signal.aborted ? 'expired' : 'failed'
  }

  async function begin(): Promise<void> {
    problem = undefined
    const before = cancels
    const one = await launch()
    if (before !== cancels) { one.abort.abort(); return }
    running = one
    // Only a link that is followed by a space or a line end: it may come in pieces.
    const url = await until(one, () => [...one.printed.matchAll(/https:\/\/\S+(?=\s)/g)].map(match => signInLink(match[0])).find(link => link !== undefined), waits.link)
    if (running !== one) return
    if (url === undefined) {
      running = undefined
      one.abort.abort()
      await one.over
      fail('no-link', 'Claude Code showed no sign-in link.')
    }
    one.url = url!
    // After the code was sent, `code` looks at the end itself.
    void one.over.then(code => ended(one, code))
  }

  return {
    view(): { url?: string; problem?: string } | undefined {
      if (running?.url !== undefined) return { url: running.url }
      return problem === undefined ? undefined : { problem }
    },
    /** One at a time: while one runs, its link stays. */
    start(): Promise<void> {
      if (running?.url !== undefined) return Promise.resolve()
      starting ??= begin().finally(() => { starting = undefined })
      return starting
    },
    async code(given: string): Promise<void> {
      const code = given.trim()
      if (!/^\S{1,4096}$/.test(code)) throw new SetupError(400, 'That is not the whole code. Copy all of it.', 'incomplete')
      const one = running
      if (one?.url === undefined) return fail('expired', 'This sign-in has ended. Start it again.')
      const asked = one.printed.match(INCOMPLETE)?.length ?? 0
      one.answering = true
      one.send(code)
      const end = await until(one, (exit) => {
        if (exit !== undefined) return { exit }
        return (one.printed.match(INCOMPLETE)?.length ?? 0) > asked ? 'incomplete' as const : undefined
      }, waits.code)
      // Cancelled meanwhile.
      if (running !== one) return
      // It waits for the code again, so the same link is still good.
      if (end === 'incomplete') {
        one.answering = false
        throw new SetupError(400, 'That is not the whole code. Copy all of it.', 'incomplete')
      }
      const isIn = end !== undefined && end.exit === 0 && await signedIn()
      if (running !== one) return
      running = undefined
      if (end === undefined) { one.abort.abort(); return fail('failed', 'Claude Code did not finish the sign-in.') }
      if (!isIn) return fail('bad-code', 'That code did not work. Sign in again.')
      problem = undefined
    },
    async cancel(): Promise<void> {
      cancels += 1
      const one = running
      running = undefined
      problem = undefined
      one?.abort.abort()
      await one?.over
    },
  }
}
