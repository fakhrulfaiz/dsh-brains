/** Codex as an agent, with the `codex` program and the sign-in of the person whose computer this is. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import { mountAgent, settingsSchema, type AgentSettings } from '../agent.ts'
import { answer } from './answer.ts'
import { readModels } from './models.ts'
import { KEY_NAME } from './program.ts'
import { look } from './setup.ts'
import { createSignIn } from './sign-in.ts'

export type { CodexConfig } from './program.ts'
export type CodexSettings = AgentSettings
export { KEY_NAME }

export const name = 'cli-agents-codex'
export const inject = ['brains', 'agents', 'subprocess']
export const Config = settingsSchema()

export function apply(ctx: Context, config: CodexSettings = {}): void {
  mountAgent(ctx, config, {
    id: 'codex',
    name: 'Codex',
    program: 'codex',
    takesImages: true,
    key: { name: KEY_NAME, variable: KEY_NAME },
    answer: (settings, question, out) => answer(ctx, settings, question, out),
    look: settings => look(ctx, settings),
    models: settings => readModels(ctx, settings),
    signIn: (current, signedIn) => createSignIn(ctx, current, signedIn),
  })
}
