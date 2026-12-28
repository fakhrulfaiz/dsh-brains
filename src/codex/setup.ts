/** What Codex says about itself. */
import { tmpdir } from 'node:os'
import type { Context } from '@deepseek-ai/cordis'
import { object, text, type Json } from '../json.ts'
import { run } from '../program.ts'
import type { AgentStatus } from '../types.ts'
import { connect, hasKey, launch, type CodexConfig } from './program.ts'

const WAIT_MS = 20_000
const LIMITS_MS = 10_000
/** How the program says that a sign-in is over. */
const ENDED = /sign in again|log out and|could not be refreshed|401 unauthorized/i
const INSTALL = 'npm install -g @openai/codex'
const PLANS: ReadonlyArray<[RegExp, string]> = [
  [/^free$/, 'Free'], [/^go$/, 'Go'], [/^plus$/, 'Plus'], [/^(pro|prolite|promax)$/, 'Pro'], [/^team$/, 'Team'],
  [/^(business|self_serve_business)/, 'Business'], [/^(enterprise|ent26)/, 'Enterprise'], [/^edu/, 'Edu'],
]

const reason = (error: unknown): string => error instanceof Error ? error.message : ''

export async function look(ctx: Context, config: CodexConfig): Promise<AgentStatus> {
  const version = await run(ctx, launch(config), ['--version'], WAIT_MS)
  if (!version.started || version.code === 127) return { kind: 'not-installed', install: INSTALL }
  if (version.code !== 0) return { kind: 'error', problem: 'The program does not run.' }
  // The key is used whatever else is signed in.
  if (hasKey(config)) return { kind: 'signed-in', apiKey: true }
  const server = connect(ctx, config, tmpdir(), AbortSignal.timeout(WAIT_MS + LIMITS_MS))
  try {
    await server.hello()
    let read: Json
    try {
      read = await server.ask('account/read', { refreshToken: false })
    } catch (error) {
      if (ENDED.test(reason(error))) return { kind: 'signed-out' }
      throw error
    }
    // It also names the email, which stays here.
    const account = object(read['account'])
    if (read['account'] == null) return read['requiresOpenaiAuth'] === true ? { kind: 'signed-out' } : { kind: 'signed-in' }
    if (account['type'] === 'apiKey') return { kind: 'signed-in', apiKey: true }
    if (account['type'] !== 'chatgpt') return { kind: 'signed-in' }
    // A sign-in that was taken back still reads as signed in; asking for the plan's limits, which costs nothing, shows it.
    const ended = await server.ask('account/rateLimits/read', undefined, LIMITS_MS).then(() => false, (error: unknown) => ENDED.test(reason(error)))
    if (ended) return { kind: 'signed-out' }
    const plan = PLANS.find(([pattern]) => pattern.test(text(account['planType'])))?.[1]
    return { kind: 'signed-in', ...(plan === undefined ? {} : { plan }) }
  } catch {
    return { kind: 'error', problem: 'The program did not say whether it is signed in.' }
  } finally {
    await server.end()
  }
}
