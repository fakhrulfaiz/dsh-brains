/** What a brain is: a whole agent that answers a chat. Whoever knows how to start one registers it on `ctx.brains`. */

export interface BrainModel {
  id: string
  name: string
}

/** Something the agent did or said on the way to its answer. It has happened already: nobody runs it again. */
export type BrainStep = (
  | { kind: 'call'; id: string; call: string; name: string; input: string; at: number }
  | { kind: 'result'; id: string; call: string; output: string; failed?: boolean; at: number }
  | { kind: 'said'; id: string; text: string; at: number }
) & {
  /** The call that started the agent's own helper this belongs to. */
  parent?: string
}

export interface BrainQuestion {
  /** The chat's DSH session. */
  chat: string
  model?: string
  /** What the person wrote since this brain answered last. */
  text: string
  /** What was said meanwhile without this brain; for a new private session, the conversation so far. */
  earlier?: string
  /** The agent's private session to go on with; absent: start one. */
  resume?: string
  /** Pictures that came with `text`, in order. */
  images?: readonly BrainImage[]
  signal: AbortSignal
}

export interface BrainImage {
  /** `image/png`, `image/jpeg`, `image/gif` or `image/webp`. */
  mediaType: string
  /** base64, without a `data:` start. */
  data: string
}

export interface BrainOut {
  step(step: BrainStep): void
  /**
   * A piece of what the agent is writing now, only to show it live. The next `step` or the end closes it, and brings the whole
   * text again: what is saved never depends on these pieces. Absent: nobody shows them.
   */
  words?(piece: string): void
  /** The agent's private session, as soon as it is known. */
  session(id: string): void
}

export interface BrainUsage {
  input: number
  output: number
  cached: number
}

export type BrainEnd =
  | { ok: true; answer: string; usage?: BrainUsage }
  /** `lost`: there is no such private session any more; the plugin asks once more, for a new one. `problem` is shown to the person. */
  | { ok: false; problem: string; lost?: boolean }

export interface Brain {
  /** Lower case letters, digits and `-`, or `custom:<id>`. */
  id: string
  name: string
  /** It reads `question.images`. Without this the chat treats it as a model that cannot see pictures. */
  takesImages?: boolean
  models?(): Promise<readonly BrainModel[]>
  /** Resolves when the agent is done and nothing of it runs any more, also after `signal`. */
  answer(question: BrainQuestion, out: BrainOut): Promise<BrainEnd>
}

/** How an agent's program is doing on this computer. */
export type AgentStatus =
  | { kind: 'checking' }
  | { kind: 'not-installed'; install: string }
  | { kind: 'signed-out' }
  /** `plan`: the plan in words, when the program says it. */
  | { kind: 'signed-in'; plan?: string; apiKey?: boolean }
  | { kind: 'error'; problem: string }

/** What the settings page shows of one agent. */
export interface AgentState {
  status: AgentStatus
  /** Still finding out; ask again soon. */
  pending?: boolean
  enabled: boolean
  /** The model used when a chat names none; null: what the program itself uses. */
  model: string | null
  models: readonly BrainModel[]
  /** The program chosen instead of `program`; null: `program`. */
  command: string | null
  program: string
  /** Absent: a key cannot be kept here. `locked`: it is set outside and cannot be changed here. */
  key?: { saved: boolean; locked: boolean }
  /** A sign-in that runs (`url`), or why the last one did not work. */
  signIn?: {
    url?: string
    /** The person types this on the page behind `url`, and the program notices by itself. Absent: that page gives a code to paste here. */
    showCode?: string
    problem?: string
  }
  canSave: boolean
}

export interface AgentChanges {
  enabled?: boolean
  model?: string | null
  command?: string | null
}

/** What an agent's plugin adds on `ctx.cliAgents` so that a person can set it up. */
export interface AgentSetup {
  id: string
  name: string
  /** Answers at once, with what is known. */
  state(): Promise<AgentState>
  /** Asks the program again and waits for it. */
  check(): Promise<void>
  save(changes: AgentChanges): Promise<void>
  setKey?(key: string): Promise<void>
  removeKey?(): Promise<void>
  signIn?: {
    start(): Promise<void>
    /** Only for a sign-in whose page gives a code. */
    code?(code: string): Promise<void>
    cancel(): Promise<void>
  }
}
