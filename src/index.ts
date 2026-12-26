/** DSH plugin: whole agents, such as Claude Code, answer a chat as its brain. */
import type { Context } from '@deepseek-ai/cordis'
import { BrainAdapter, PROVIDER } from './adapter.ts'
import type { Brain } from './types.ts'

export { modelId, parseModel, PROVIDER } from './adapter.ts'
export { SESSION, STEP, type SessionRecord, type StepRecord } from './records.ts'
export type * from './types.ts'

export const name = 'brains'
export const inject = ['llm', 'sessions']

export interface Brains {
  /** @returns takes it out again. */
  register(brain: Brain): () => void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    brains: Brains
  }
}

export function apply(ctx: Context): void {
  const known = new Map<string, Brain>()
  const changed = (): void => { ctx.emit('llm/models-updated', PROVIDER) }
  ctx.llm.registerAdapter([PROVIDER], new BrainAdapter(known, id => ctx.sessions.get(id)))
  ctx.provide('brains', {
    register(brain) {
      if (known.has(brain.id)) throw new Error(`brain "${brain.id}" is registered already`)
      known.set(brain.id, brain)
      changed()
      return () => { if (known.get(brain.id) === brain) { known.delete(brain.id); changed() } }
    },
  })
}
