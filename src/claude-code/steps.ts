/** Claude Code's stream as the steps of a brain. */
import type { BrainStep } from '../types.ts'
import { object, rows, text, type Json } from './json.ts'

const MAX_STEPS = 500
const MAX_TEXT = 8_000
const CUT = '… (cut)'

const short = (value: string): string => value.length <= MAX_TEXT ? value : value.slice(0, MAX_TEXT) + CUT

/** Shortens long texts inside, so that the input stays valid JSON. */
const shorten = (value: unknown): unknown =>
  typeof value === 'string' ? short(value)
    : Array.isArray(value) ? value.slice(0, 100).map(shorten)
      : typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).slice(0, 100).map(([key, inner]) => [key, shorten(inner)]))
        : value

const outputOf = (content: unknown): string =>
  typeof content === 'string' ? content : rows(content).map(part => part['type'] === 'image' ? '[image]' : text(part['text'])).filter(part => part !== '').join('\n')

export class ClaudeSteps {
  private count = 0
  /** Which call of Claude Code itself a helper's call belongs to, also for a helper of a helper. */
  private readonly owner = new Map<string, string>()

  constructor(private readonly add: (step: BrainStep) => void) {}

  /** Whether it is a call of Claude Code itself, not of a helper. */
  isOwn(call: string): boolean {
    return !this.owner.has(call)
  }

  read(frame: Json): void {
    if (frame['type'] !== 'assistant' && frame['type'] !== 'user') return
    const message = object(frame['message'])
    const starter = text(frame['parent_tool_use_id'])
    const parent = starter === '' ? {} : { parent: this.owner.get(starter) ?? starter }
    for (const block of rows(message['content'])) {
      const at = Date.now()
      if (frame['type'] === 'assistant' && block['type'] === 'text' && text(block['text']).trim() !== '') {
        this.keep({ kind: 'said', id: `${text(message['id'])}-${this.count}`, text: text(block['text']), at, ...parent })
      } else if (frame['type'] === 'assistant' && block['type'] === 'tool_use') {
        const call = text(block['id'])
        if (parent.parent !== undefined) this.owner.set(call, parent.parent)
        this.keep({ kind: 'call', id: call, call, name: text(block['name']), input: JSON.stringify(shorten(block['input'] ?? {})), at, ...parent })
      } else if (frame['type'] === 'user' && block['type'] === 'tool_result') {
        const call = text(block['tool_use_id'])
        this.keep({ kind: 'result', id: `${call}-result`, call, output: short(outputOf(block['content'])), ...(block['is_error'] === true ? { failed: true } : {}), at, ...parent })
      }
    }
  }

  private keep(step: BrainStep): void {
    // A result always follows its call, else the call would look unfinished.
    if (this.count >= MAX_STEPS && step.kind !== 'result') return
    this.count += 1
    this.add(step)
  }
}
