/** The web part: saved steps become the harness's own tool rows. */
import type { Context } from '@deepseek-ai/cordis'
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { expect, it, vi } from 'vitest'
import { apply } from '../src/client/index.ts'
import type { BrainStep } from '../src/index.ts'

// The harness's controls bring their style sheets, which only its page can load.
vi.mock('@deepseek-ai/dsh-client-ui-primitives/client', () => ({}))

const STEP = 'plugin:brains/step'
type Definition = Omit<ConversationNodeDefinition<any>, 'match'> & { match: Record<string, (event: unknown) => { id: string; role: string } | null> }

/** The rows of a turn, the way the harness builds them. */
function rows(steps: BrainStep[], isOver: boolean) {
  const definitions: Definition[] = []
  apply({ inject: () => undefined, uiConversation: { events: { register: (definition: Definition) => { definitions.push(definition) } } } } as unknown as Context)
  const turn = { turn: 1, status: isOver ? 'closed' : 'open', end: { seq: 99, time: 99 } }
  return definitions.flatMap((definition) => {
    const contexts = new Map<string, any>()
    steps.forEach((step, seq) => {
      const event = { type: STEP, seq, time: seq, data: { brain: 'claude-code', step } }
      const match = definition.match[STEP]!(event)
      if (match === null) return
      const found = { event, location: { kind: 'step', turn, step: { step: 1 } } }
      const context = contexts.get(match.id) ?? { key: match.id, id: match.id }
      if (context.start === undefined && match.role === 'start') Object.assign(context, { start: found, state: definition.start(context, found as never, undefined as never) })
      else if (context.start !== undefined) context.state = definition.update(context, found as never)
      contexts.set(match.id, context)
    })
    return [...contexts.values()].map(context => definition.buildViewNode!(context) as any)
  })
}

const at = 0
const edit: BrainStep[] = [
  { kind: 'said', id: 's1', text: 'I fix it.', at },
  { kind: 'call', id: 'c1', call: 'c1', name: 'Edit', input: '{"file_path":"a.js","old_string":"-","new_string":"+"}', at },
]

it('an edit is an Edit row with what it changed, and words are a message', () => {
  const [call, said] = rows([...edit, { kind: 'result', id: 'r1', call: 'c1', output: 'ok', at }], true)
  expect(call).toMatchObject({ kind: 'tool-call', anchorSeq: 1, data: { root: { kind: 'tool-result', name: 'edit', isError: false, meta: { diffs: [{ path: 'a.js', oldText: '-', newText: '+' }] } } } })
  expect(said).toMatchObject({ kind: 'assistant-step', data: { blocks: [{ kind: 'text', text: 'I fix it.' }] } })
})

it('what a helper does is below the call that started it', () => {
  const [call] = rows([
    { kind: 'call', id: 'c2', call: 'c2', name: 'Task', input: '{}', at },
    { kind: 'call', id: 'c3', call: 'c3', name: 'Read', input: '{}', at, parent: 'c2' },
    { kind: 'result', id: 'r3', call: 'c3', output: 'x', at, parent: 'c2' },
  ], false)
  expect(call.data.root).toMatchObject({ phase: 'start', name: 'subagent', subCalls: [{ kind: 'tool-result', name: 'read', parentCallId: 'c2' }] })
})

it('a call that never ended is running while the turn is, and stopped after it', () => {
  expect(rows(edit, false)[0].data.root).toMatchObject({ phase: 'start' })
  expect(rows(edit, true)[0].data.root).toMatchObject({ isError: true, error: { code: 'interrupted' } })
})

it('adds the settings page only where the server can set an agent up', async () => {
  const sections = async (response: () => Response): Promise<string[]> => {
    const added: string[] = []
    const settings = {
      effect: (run: () => () => void) => { run() },
      locale: { register: () => () => {}, bind: () => (key: string) => key },
      slots: { inject: (slot: string, work: () => unknown) => { work(); if (slot.startsWith('settings.')) added.push(slot); return () => {} }, register: () => undefined },
    }
    const fetch = vi.fn(async () => response())
    vi.stubGlobal('fetch', fetch)
    vi.stubGlobal('document', { baseURI: 'http://localhost/', createElement: () => ({ remove() {} }), head: { append() {} } })
    apply({ uiConversation: { events: { register: () => undefined } }, inject: (_: string[], work: (child: unknown) => void) => { work(settings) } } as unknown as Context)
    await vi.waitFor(() => { expect(fetch).toHaveBeenCalled() })
    await new Promise(resolve => setTimeout(resolve, 10))
    vi.unstubAllGlobals()
    return added
  }
  // The core alone has no routes.
  expect(await sections(() => new Response('not found', { status: 404 }))).toEqual([])
  expect(await sections(() => Response.json({ agents: [] }))).toEqual([])
  expect(await sections(() => Response.json({ agents: [{ id: 'claude-code' }] }))).toEqual(['settings.section', 'settings.section.icon'])
})
