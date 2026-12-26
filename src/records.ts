/** What the plugin keeps in the chat's DSH session. A DSH without the plugin skips these records. */
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import type { BrainStep } from './types.ts'

export const STEP = 'plugin:brains/step'
export const SESSION = 'plugin:brains/session'

export interface StepRecord {
  brain: string
  step: BrainStep
}

export interface SessionRecord {
  brain: string
  /** The chat it was written in: a fork carries the record, but must not go on in the same private session. */
  chat: string
  /** The agent's own id of its session. */
  id: string
  /** The last message the agent got. */
  seen: string
}

declare module '@deepseek-ai/dsh-session' {
  interface PluginRecordMap {
    [STEP]: StepRecord
    [SESSION]: SessionRecord
  }
}

const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''

/** The newest private session of `brain` in this chat. */
export function lastSession(events: readonly SessionEvent[], brain: string, chat: string): SessionRecord | undefined {
  for (let at = events.length - 1; at >= 0; at--) {
    const record = pluginRecordOf(events[at]!)
    if (record?.type !== SESSION) continue
    const data = record.data as Partial<SessionRecord> | null
    if (data?.brain !== brain) continue
    return data.chat === chat && isText(data.id) && isText(data.seen) ? data as SessionRecord : undefined
  }
  return undefined
}
