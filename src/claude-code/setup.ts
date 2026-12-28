/** What Claude Code says about itself. */
import type { Context } from '@deepseek-ai/cordis'
import type { AgentStatus } from '../types.ts'
import { object, text } from './json.ts'
import { run, type ClaudeConfig } from './program.ts'

/** Its own name: `ANTHROPIC_API_KEY` may hold the key of the harness's own models, and Claude Code would leave the person's plan for it. */
export const KEY_NAME = 'CLI_AGENTS_CLAUDE_API_KEY'

const WAIT_MS = 15_000
const PLANS: Readonly<Record<string, string>> = { pro: 'Pro', max: 'Max', team: 'Team', enterprise: 'Enterprise' }
const INSTALL = process.platform === 'win32' ? 'irm https://claude.ai/install.ps1 | iex' : 'curl -fsSL https://claude.ai/install.sh | bash'

export async function look(ctx: Context, config: ClaudeConfig): Promise<AgentStatus> {
  const version = await run(ctx, config, ['--version'], WAIT_MS)
  if (!version.started || version.code === 127) return { kind: 'not-installed', install: INSTALL }
  if (version.code !== 0) return { kind: 'error', problem: 'The program does not run.' }
  // It ends with 1 when nobody is signed in, so only what it says counts. It also names the email, which stays here.
  const said = await run(ctx, config, ['auth', 'status', '--json'], WAIT_MS)
  let status: Record<string, unknown>
  try { status = object(JSON.parse(said.stdout)) } catch { status = {} }
  if (status['loggedIn'] === false) return { kind: 'signed-out' }
  if (status['loggedIn'] !== true) return { kind: 'error', problem: 'The program did not say whether it is signed in.' }
  // A key counts before a sign-in.
  if (text(status['authMethod']).startsWith('api_key') || text(status['apiKeySource']) !== '') return { kind: 'signed-in', apiKey: true }
  const plan = PLANS[text(status['subscriptionType']).toLowerCase()]
  return { kind: 'signed-in', ...(plan === undefined ? {} : { plan }) }
}
