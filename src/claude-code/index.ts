/** Claude Code as a brain, with the `claude` program and the sign-in of the person whose computer this is. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import z from '@deepseek-ai/schemastery'
import type {} from '../index.ts'
import type {} from '../setup.ts'
import { answer } from './answer.ts'
import { createClaude, read, type ClaudeSettings } from './setup.ts'

export type { ClaudeConfig } from './program.ts'
export { KEY_NAME, type ClaudeSettings } from './setup.ts'

export const name = 'cli-agents-claude-code'
export const inject = ['brains', 'agents', 'subprocess']

/** The volatile fields change without a restart, so a running answer goes on. */
export const Config: z = z.object({
  command: z.string().volatile(),
  model: z.string().volatile(),
  enabled: z.boolean().default(true).volatile(),
  env: z.dict(z.string()),
}) as never

export function apply(ctx: Context, config: ClaudeSettings = {}): void {
  let off: (() => void) | undefined
  /** Switched off, it is not in the model menu. */
  const sync = (): void => {
    if (read(config.enabled) === false) {
      off?.()
      off = undefined
    } else {
      off ??= ctx.brains.register({
        id: 'claude-code',
        name: 'Claude Code',
        takesImages: true,
        models: () => claude.models(),
        answer: async (question, out) => answer(ctx, await claude.current(), question, out),
      }, { isDefault: true })
    }
  }
  const claude = createClaude(ctx, config, sync)
  ctx.effect(() => {
    sync()
    return () => { off?.(); off = undefined }
  }, 'Claude Code as a brain')
  ctx.effect(() => () => claude.stop(), 'Claude Code sign-in')
  // A change made in the YAML file.
  ctx.on('loader/volatile-update' as never, sync as never)
  ctx.inject(['cliAgents'], (child) => { child.effect(() => child.cliAgents.register(claude.setup)) })
  // The plugin has its own page.
  ctx.inject(['settings'], (child) => { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber)) })
}
