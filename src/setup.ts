/** The agents a person can set up. Knows no particular agent: each one's plugin adds its own. */
import type { AgentSetup } from './types.ts'

export interface Setups {
  /** @returns takes it out again. */
  register(setup: AgentSetup): () => void
  list(): readonly AgentSetup[]
}

/** Something a person asked for that cannot be done, in words for them. `code` lets the page say it in their language. */
export class SetupError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) {
    super(message)
  }
}

export function createSetups(): Setups {
  const known = new Map<string, AgentSetup>()
  return {
    register(setup) {
      if (known.has(setup.id)) throw new Error(`the setup of "${setup.id}" is there already`)
      known.set(setup.id, setup)
      return () => { if (known.get(setup.id) === setup) known.delete(setup.id) }
    },
    list: () => [...known.values()],
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    cliAgents: Setups
  }
}
