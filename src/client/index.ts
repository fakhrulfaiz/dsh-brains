/** The web page: the steps of a brain, drawn with the harness's own rows for its own tools, and the settings page. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ConversationMatch, ConversationNodeContext, ConversationNodeDefinitionInput, ConversationViewNode, StartedToolCall, ToolCallBlock, ToolResultNode } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import type { StepRecord } from '../records.ts'
import { liveWords } from './live.tsx'
import { settingsPage } from './settings.tsx'

export const name = 'cli-agents-web'
export const inject = ['uiConversation']

type Step = StepRecord['step']
const STEP = 'plugin:brains/step'

/** The harness's name for the same tool, whose row knows how to show it. */
const NAMES: Readonly<Record<string, string>> = {
  Bash: 'bash', Read: 'read', Write: 'write', Edit: 'edit', Glob: 'glob', Grep: 'grep',
  WebFetch: 'web_fetch', WebSearch: 'web_search', Task: 'subagent', Agent: 'subagent', TodoWrite: 'todo_write', AskUserQuestion: 'ask_user_question',
}

const stepOf = (event: ConversationMatch['event']): Step | undefined => {
  const step = (event.data as Partial<StepRecord> | null)?.step
  return typeof step === 'object' && step !== null && typeof step.id === 'string' ? step : undefined
}

const place = (match: ConversationMatch): { turn: number; step: number } => ({
  turn: match.location.kind === 'step' || match.location.kind === 'turn' ? match.location.turn.turn : 0,
  step: match.location.kind === 'step' ? match.location.step.step : 0,
})

function started(match: ConversationMatch, step: Extract<Step, { kind: 'call' }>): StartedToolCall {
  return {
    phase: 'start', callId: step.call, ...(step.parent === undefined ? {} : { parentCallId: step.parent }), name: NAMES[step.name] ?? step.name,
    argsRaw: step.input, args: PartialArguments.fromText(step.input), ...place(match), time: match.event.time, subCalls: [],
  }
}

/** An edit shows what it changed. */
function changed(call: StartedToolCall): { diffs: Array<{ path: string; oldText: string | null; newText: string }> } | undefined {
  if (call.name !== 'edit') return undefined
  const path = call.args.text('file_path')
  const oldText = call.args.text('old_string')
  const newText = call.args.text('new_string')
  return path === undefined || oldText === undefined || newText === undefined ? undefined : { diffs: [{ path, oldText: oldText === '' ? null : oldText, newText }] }
}

function finished(match: ConversationMatch, step: Extract<Step, { kind: 'result' }>, call: StartedToolCall): ToolResultNode {
  return {
    kind: 'tool-result', seq: match.event.seq, time: match.event.time, callId: call.callId, ...(call.parentCallId === undefined ? {} : { parentCallId: call.parentCallId }),
    name: call.name, args: call.args, call: { name: call.name, argsRaw: call.argsRaw }, callTime: call.time,
    content: step.output === '' ? [] : [{ type: 'text', text: step.output }], isError: step.failed === true, meta: changed(call), subCalls: call.subCalls,
  }
}

const isRunning = (block: ToolCallBlock): block is StartedToolCall => !('kind' in block)

/** The call with what this step adds to it or to one of its helper's calls. */
function next(root: ToolCallBlock, match: ConversationMatch, step: Step): ToolCallBlock {
  if (step.kind === 'said') return root
  if (step.parent === undefined) return step.kind === 'result' && isRunning(root) ? finished(match, step, root) : root
  const subCalls = step.kind === 'call'
    ? [...root.subCalls, started(match, step)]
    : root.subCalls.map(call => call.callId === step.call && isRunning(call) ? finished(match, step, call) : call)
  return { ...root, subCalls }
}

/** A call that was still open when the turn ended was stopped. */
function stopped(block: ToolCallBlock, end: { seq: number; time: number }): ToolCallBlock {
  const subCalls = block.subCalls.map(call => stopped(call, end))
  if (!isRunning(block)) return subCalls.every((call, at) => call === block.subCalls[at]) ? block : { ...block, subCalls }
  return {
    kind: 'tool-result', seq: end.seq, time: end.time, callId: block.callId, ...(block.parentCallId === undefined ? {} : { parentCallId: block.parentCallId }),
    name: block.name, args: block.args, call: { name: block.name, argsRaw: block.argsRaw }, callTime: block.time,
    content: [], isError: true, error: { name: 'Interrupted', code: 'interrupted' }, subCalls,
  }
}

function endOf(context: ConversationNodeContext): { seq: number; time: number } | undefined {
  const location = context.start?.location
  return (location?.kind === 'turn' || location?.kind === 'step') && location.turn.status === 'closed' ? location.turn.end : undefined
}

const node = (context: ConversationNodeContext, kind: string, data: unknown): ConversationViewNode => ({
  key: context.key, kind, id: context.id, target: 'chat', anchorSeq: context.start!.event.seq, location: context.start!.location, visibility: 'visible', data,
}) as ConversationViewNode

const calls: ConversationNodeDefinitionInput<ToolCallBlock> = {
  kind: 'brain-call',
  target: 'chat',
  match: { [STEP]: (event) => {
    const step = stepOf(event)
    if (step === undefined || step.kind === 'said') return null
    return { id: step.parent ?? step.call, role: step.kind === 'call' && step.parent === undefined ? 'start' : 'update' }
  } },
  start: (_context, match) => started(match, stepOf(match.event) as Extract<Step, { kind: 'call' }>),
  update: (context, match) => next(context.state, match, stepOf(match.event)!),
  buildViewNode: (context) => {
    if (context.state === undefined || context.start === undefined) return null
    const end = endOf(context)
    return node(context, 'tool-call', { root: end === undefined ? context.state : stopped(context.state, end) })
  },
}

/** What it said on the way; its answer is the chat's own message. */
const words: ConversationNodeDefinitionInput<{ text: string; time: number; turn: number; step: number }> = {
  kind: 'brain-said',
  target: 'chat',
  match: { [STEP]: (event) => {
    const step = stepOf(event)
    return step?.kind === 'said' && step.parent === undefined ? { id: step.id, role: 'start' } : null
  } },
  start: (_context, match) => ({ text: (stepOf(match.event) as Extract<Step, { kind: 'said' }>).text, time: match.event.time, ...place(match) }),
  update: context => context.state,
  buildViewNode: (context) => {
    if (context.state === undefined || context.start === undefined) return null
    const { text, time, turn, step } = context.state
    return node(context, 'assistant-step', { status: 'settled', turn, step, time, blocks: [{ kind: 'text', text }] })
  },
}

export function apply(ctx: Context): void {
  ctx.uiConversation.events.register(calls)
  ctx.uiConversation.events.register(words)
  liveWords(ctx)
  // Apart, so that the rows do not wait for the settings.
  ctx.inject(['slots', 'locale'] as never[], settingsPage)
}
