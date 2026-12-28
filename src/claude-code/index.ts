/** Claude Code as a brain, with the `claude` program and the sign-in of the person whose computer this is. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import { mountAgent, settingsSchema, type AgentSettings } from '../agent.ts'
import { answer } from './answer.ts'
import { readModels } from './models.ts'
import { KEY_NAME, look } from './setup.ts'
import { createSignIn } from './sign-in.ts'

export type { ClaudeConfig } from './program.ts'
export type ClaudeSettings = AgentSettings
export { KEY_NAME }

export const name = 'cli-agents-claude-code'
export const inject = ['brains', 'agents', 'subprocess']
export const Config = settingsSchema()

export function apply(ctx: Context, config: ClaudeSettings = {}): void {
  mountAgent(ctx, config, {
    id: 'claude-code',
    name: 'Claude Code',
    program: 'claude',
    takesImages: true,
    key: { name: KEY_NAME, variable: 'ANTHROPIC_API_KEY' },
    answer: (settings, question, out) => answer(ctx, settings, question, out),
    look: settings => look(ctx, settings),
    models: settings => readModels(ctx, settings),
    signIn: (current, signedIn) => createSignIn(ctx, current, signedIn),
  })
}
