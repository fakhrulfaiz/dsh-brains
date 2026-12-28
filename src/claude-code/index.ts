/** Claude Code as a brain, with the `claude` program and the sign-in of the person whose computer this is. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type { BrainModel } from '../types.ts'
import type {} from '../index.ts'
import { answer } from './answer.ts'
import { readModels } from './models.ts'
import type { ClaudeConfig } from './program.ts'

export type { ClaudeConfig } from './program.ts'

export const name = 'cli-agents-claude-code'
export const inject = ['brains', 'agents', 'subprocess']

const FRESH_MS = 60 * 60_000

export function apply(ctx: Context, config: ClaudeConfig = {}): void {
  let models: { at: number; list: Promise<BrainModel[]> } | undefined
  ctx.effect(() => ctx.brains.register({
    id: 'claude-code',
    name: 'Claude Code',
    models() {
      if (models === undefined || Date.now() - models.at > FRESH_MS) {
        const list = readModels(ctx, config)
        models = { at: Date.now(), list }
        list.catch(() => { if (models?.list === list) models = undefined })
      }
      return models.list
    },
    answer: (question, out) => answer(ctx, config, question, out),
  }, { isDefault: true }), 'Claude Code as a brain')
}
