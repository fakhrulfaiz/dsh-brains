/** What Claude Code may do, from the permission the person picked for the chat, and its questions as the harness's own. */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type {} from '@deepseek-ai/dsh-user-approval'
import type {} from '@deepseek-ai/dsh-user-questions'
import { object, rows, text, type Json } from './json.ts'

const REASON_LENGTH = 600
/** Only reads the web. */
const FREE: ReadonlySet<string> = new Set(['WebFetch', 'WebSearch'])

export function permissionArgs(ctx: Context, agent: Agent): string[] {
  const mode = ctx.get('sandboxPolicy')?.resolve({ session: agent.session }).mode ?? 'workspace-write'
  if (mode === 'danger-full-access') return ['--permission-mode', 'bypassPermissions']
  if (mode === 'workspace-write') return ['--permission-mode', 'acceptEdits']
  return ['--permission-mode', 'default', '--disallowedTools', 'Write', 'Edit', 'NotebookEdit']
}

const deny = (message: string): Json => ({ behavior: 'deny', message })

/** Answers `can_use_tool`. `isShown`: whether the web page has a row of its own for this call, so its card can show the command itself. */
export async function decide(ctx: Context, agent: Agent, request: Json, signal: AbortSignal, isShown: (call: string) => boolean): Promise<Json> {
  const tool = text(request['tool_name'])
  const input = object(request['input'])
  if (FREE.has(tool)) return { behavior: 'allow', updatedInput: input }
  if (tool === 'AskUserQuestion') return ask(ctx, agent, input, signal)
  if (tool === 'ExitPlanMode') return deny('The person cannot see the plan here. Put it in your reply.')
  const call = text(request['tool_use_id'])
  const outcome = await ctx.get('approval')?.request({
    agent, toolName: tool, signal,
    reason: reasonOf(tool, input, text(request['display_name'])),
    ...(text(input['command']) !== '' && isShown(call) ? { callId: call as ToolCallId, displayReason: { en: 'Claude Code wants to run this command' } } : {}),
  }) ?? 'unavailable'
  if (outcome === 'allowed-once') return { behavior: 'allow', updatedInput: input }
  return deny(outcome === 'rejected' ? 'This is not allowed. Do not try it another way; say what you could not do.' : 'Nobody could answer whether this is allowed. Say what you could not do.')
}

function reasonOf(tool: string, input: Json, shown: string): string {
  const command = text(input['command'])
  const file = text(input['file_path']) || text(input['notebook_path'])
  const reason = command !== '' ? `Claude Code wants to run: ${command}` : file !== '' ? `Claude Code wants to use ${tool} on ${file}` : `Claude Code wants to use ${shown || tool}`
  return reason.length <= REASON_LENGTH ? reason : `${reason.slice(0, REASON_LENGTH)}… (${reason.length - REASON_LENGTH} more characters)`
}

async function ask(ctx: Context, agent: Agent, input: Json, signal: AbortSignal): Promise<Json> {
  const questions = rows(input['questions'])
  const service = ctx.get('userQuestions')
  if (service === undefined || questions.length === 0) return deny('The person cannot see this question here. Ask it in your reply.')
  try {
    const { answers } = await service.ask({
      agent,
      signal,
      questions: questions.map((question, at) => ({
        id: String(at),
        question: text(question['question']),
        ...(text(question['header']) === '' ? {} : { header: text(question['header']) }),
        options: rows(question['options']).map(option => ({ label: text(option['label']), ...(text(option['description']) === '' ? {} : { description: text(option['description']) }) })),
        multiSelect: question['multiSelect'] === true,
      })),
    })
    const given = new Map(answers.map(answer => [answer.id, [...answer.selected, ...(answer.custom === undefined ? [] : [answer.custom])].join(', ')]))
    return { behavior: 'allow', updatedInput: { ...input, answers: Object.fromEntries(questions.map((question, at) => [text(question['question']), given.get(String(at)) ?? ''])) } }
  } catch {
    return deny('The person did not answer. Go on without it, or ask in your reply.')
  }
}
