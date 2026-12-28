/** DSH plugin: command-line agents, such as Claude Code, answer a chat themselves. In the code such an agent is a `Brain`. */
import type { Context } from '@deepseek-ai/cordis'
import { BrainAdapter, PROVIDER } from './adapter.ts'
import { createLive, liveRoute, type LiveRoute } from './live.ts'
import type { PictureStore } from './pictures.ts'
import { createSetups } from './setup.ts'
import type { Brain } from './types.ts'

export { modelId, parseModel, PROVIDER } from './adapter.ts'
export { SetupError, type Setups } from './setup.ts'
export { SESSION, STEP, type SessionRecord, type StepRecord } from './records.ts'
export type * from './types.ts'

export const name = 'cli-agents'
export const inject = ['llm', 'sessions']

export interface Brains {
  /**
   * @param options.isDefault it steps aside for another brain with the same id, whichever comes first.
   * @returns takes it out again.
   */
  register(brain: Brain, options?: { isDefault?: boolean }): () => void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    brains: Brains
  }
}

export function apply(ctx: Context): void {
  const known = new Map<string, Brain>()
  const defaults = new Set<Brain>()
  const changed = (): void => { ctx.emit('llm/models-updated', PROVIDER) }
  const live = createLive()
  ctx.llm.registerAdapter([PROVIDER], new BrainAdapter(known, id => ctx.sessions.get(id), live, () => ctx.get('attachments' as never) as PictureStore | undefined))
  // Without a web server (terminal, SDK) there is nobody to show live words to.
  ctx.inject(['connection'] as never[], (child) => {
    const host = child as unknown as { connection: { fetch: { register(route: LiveRoute): () => Promise<void> } } }
    const { route, close } = liveRoute(live)
    child.effect(() => host.connection.fetch.register(route))
    child.effect(() => close)
  })
  ctx.provide('cliAgents', createSetups())
  ctx.provide('brains', {
    register(brain, { isDefault = false } = {}) {
      const other = known.get(brain.id)
      if (isDefault && other !== undefined && !defaults.has(other)) return () => undefined
      if (other !== undefined && (isDefault || !defaults.has(other))) throw new Error(`brain "${brain.id}" is registered already`)
      if (isDefault) defaults.add(brain)
      known.set(brain.id, brain)
      changed()
      return () => { if (known.get(brain.id) === brain) { known.delete(brain.id); changed() } }
    },
  })
}
