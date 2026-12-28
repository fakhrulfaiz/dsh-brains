/** The items of a Codex turn as the steps of an agent, under the names whose rows the web page knows. */
import type { BrainStep } from '../types.ts'
import { object, rows, text, type Json } from '../json.ts'

const MAX_STEPS = 500
const MAX_TEXT = 8_000
const CUT = '… (cut)'

const short = (value: string): string => value.length <= MAX_TEXT ? value : value.slice(0, MAX_TEXT) + CUT

/** Codex hands a command to a shell; the person wants to read the command. */
export function commandOf(value: string): string {
  const inner = /^(?:\S*\/)?(?:bash|zsh|sh) -l?c (.+)$/s.exec(value)?.[1]
  if (inner === undefined) return value
  if (inner.startsWith("'") && inner.endsWith("'")) return inner.slice(1, -1).replaceAll(`'\\''`, "'").replaceAll(`'"'"'`, "'")
  if (inner.startsWith('"') && inner.endsWith('"')) return inner.slice(1, -1).replace(/\\(["\\$`])/g, '$1')
  return inner
}

/** The two sides of a unified diff, hunk by hunk. */
function sides(diff: string): { before: string; after: string } {
  const before: string[] = []
  const after: string[] = []
  let isIn = false
  for (const line of diff.replace(/\n$/, '').split('\n')) {
    if (line.startsWith('@@')) {
      if (isIn) { before.push('…'); after.push('…') }
      isIn = true
    } else if (isIn) {
      if (line.startsWith('-')) before.push(line.slice(1))
      else if (line.startsWith('+')) after.push(line.slice(1))
      else if (!line.startsWith('\\')) { before.push(line.slice(1)); after.push(line.slice(1)) }
    }
  }
  return { before: before.join('\n'), after: after.join('\n') }
}

interface Call { name: string; input: Json; output?: string; failed?: boolean }

/** One change of a file. */
function changeOf(change: Json): Call {
  const path = text(change['path'])
  const diff = text(change['diff'])
  const kind = object(change['kind'])
  if (kind['type'] === 'add') return { name: 'Write', input: { file_path: path, content: short(diff) } }
  if (kind['type'] === 'delete') return { name: 'Edit', input: { file_path: path, old_string: short(diff), new_string: '' }, output: 'Deleted' }
  const { before, after } = sides(diff)
  const moved = text(kind['move_path'])
  return { name: 'Edit', input: { file_path: path, old_string: short(before), new_string: short(after) }, ...(moved === '' ? {} : { output: `Moved to ${moved}` }) }
}

const contentOf = (content: unknown): string => rows(content).map(part => part['type'] === 'image' ? '[image]' : text(part['text'])).filter(part => part !== '').join('\n')

/** The calls an item stands for, with what came out of them once it is done. */
function callsOf(item: Json): Call[] {
  const status = text(item['status'])
  const failed = status === 'failed' || status === 'declined'
  const end = (call: Call): Call => ({
    ...call,
    ...(failed ? { failed: true } : {}),
    ...(status === 'declined' ? { output: 'Not allowed.' } : {}),
  })
  switch (item['type']) {
    case 'commandExecution': {
      const code = item['exitCode']
      return [end({ name: 'Bash', input: { command: short(commandOf(text(item['command']))) }, output: short(text(item['aggregatedOutput'])), ...(typeof code === 'number' && code !== 0 ? { failed: true } : {}) })]
    }
    case 'fileChange':
      return rows(item['changes']).map(change => end(changeOf(change)))
    case 'mcpToolCall': {
      const output = text(object(item['error'])['message']) || contentOf(object(item['result'])['content'])
      const input = JSON.stringify(item['arguments'] ?? {})
      return [end({ name: `mcp__${text(item['server'])}__${text(item['tool'])}`, input: input.length <= MAX_TEXT ? object(item['arguments']) : { arguments: short(input) }, output: short(output) })]
    }
    case 'webSearch': {
      const action = object(item['action'])
      const url = text(action['url'])
      return [url === '' ? { name: 'WebSearch', input: { query: text(item['query']) || text(action['query']) } } : { name: 'WebFetch', input: { url } }]
    }
    case 'collabAgentToolCall': {
      const prompt = short(text(item['prompt']))
      return prompt === '' ? [] : [end({ name: 'Agent', input: { description: prompt.split('\n')[0]!.slice(0, 80), prompt } })]
    }
    default:
      return []
  }
}

export class CodexSteps {
  private count = 0
  private plans = 0
  private readonly started = new Set<string>()
  private readonly changed = new Map<string, string[]>()

  constructor(private readonly add: (step: BrainStep) => void) {}

  /** Whether there is a row for this call. */
  has(call: string): boolean {
    return this.started.has(call)
  }

  files(item: string): string[] {
    return this.changed.get(item) ?? []
  }

  /** `item/started` and `item/completed`. */
  read(item: Json, isDone: boolean): void {
    const id = text(item['id'])
    const at = Date.now()
    if (isDone && (item['type'] === 'agentMessage' || item['type'] === 'plan')) {
      if (text(item['text']).trim() !== '') this.keep({ kind: 'said', id: `${id}-${this.count}`, text: text(item['text']), at })
      return
    }
    // What was searched is only known at the end.
    if (item['type'] === 'webSearch' && !isDone) return
    if (item['type'] === 'fileChange') this.changed.set(id, rows(item['changes']).map(change => text(change['path'])))
    callsOf(item).forEach((call, index) => {
      // The first keeps the item's id, so that an approval finds its row.
      const callId = index === 0 ? id : `${id}#${index}`
      if (!this.started.has(callId)) {
        this.started.add(callId)
        this.keep({ kind: 'call', id: callId, call: callId, name: call.name, input: JSON.stringify(call.input), at })
      }
      if (isDone) this.keep({ kind: 'result', id: `${callId}-result`, call: callId, output: call.output ?? '', ...(call.failed === true ? { failed: true } : {}), at })
    })
  }

  /** `turn/plan/updated`, as the harness's own list of things to do. */
  plan(plan: unknown): void {
    const todos = rows(plan).map(row => ({ content: short(text(row['step'])), status: row['status'] === 'inProgress' ? 'in_progress' : text(row['status']) }))
    if (todos.length === 0) return
    const call = `plan-${Date.now()}-${++this.plans}`
    this.keep({ kind: 'call', id: call, call, name: 'TodoWrite', input: JSON.stringify({ todos }), at: Date.now() })
    this.keep({ kind: 'result', id: `${call}-result`, call, output: '', at: Date.now() })
  }

  private keep(step: BrainStep): void {
    // A result always follows its call, else the call would look unfinished.
    if (this.count >= MAX_STEPS && step.kind !== 'result') return
    this.count += 1
    this.add(step)
  }
}
