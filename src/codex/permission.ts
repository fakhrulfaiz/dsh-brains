/** What Codex may do, from the permission the person picked for the chat, and its questions as the harness's own. */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type {} from '@deepseek-ai/dsh-user-approval'
import type {} from '@deepseek-ai/dsh-user-questions'
import { object, rows, text, type Json } from '../json.ts'

const REASON_LENGTH = 600

export interface Access {
  mode: 'read-only' | 'workspace-write' | 'danger-full-access'
  /** For `thread/start` and `thread/resume`. */
  thread: Json
  /** For `turn/start`; this is what counts, also over the person's `config.toml`. */
  turn: Json
}

export function accessOf(ctx: Context, agent: Agent): Access {
  const mode = ctx.get('sandboxPolicy')?.resolve({ session: agent.session }).mode ?? 'workspace-write'
  const asks = { approvalPolicy: mode === 'danger-full-access' ? 'never' : 'on-request', approvalsReviewer: 'user' }
  const sandboxPolicy = mode === 'danger-full-access' ? { type: 'dangerFullAccess' }
    : mode === 'read-only' ? { type: 'readOnly', networkAccess: false }
      : { type: 'workspaceWrite', writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false }
  return { mode, thread: { ...asks, sandbox: mode }, turn: { ...asks, sandboxPolicy } }
}

const cut = (value: string): string => value.length <= REASON_LENGTH ? value : `${value.slice(0, REASON_LENGTH)}… (${value.length - REASON_LENGTH} more characters)`

export interface Asking {
  ctx: Context
  agent: Agent
  access: Access
  signal: AbortSignal
  /** The command, as the web page shows it. */
  command(value: string): string
  /** The files of a change that was announced. */
  files(item: string): string[]
  /** Whether the web page has a row of its own for this call, so its card can show the command itself. */
  isShown(item: string): boolean
}

async function may(asking: Asking, toolName: string, reason: string, command?: string): Promise<boolean> {
  if (asking.access.mode === 'danger-full-access') return true
  const outcome = await asking.ctx.get('approval')?.request({
    agent: asking.agent, toolName, signal: asking.signal, reason: cut(reason),
    ...(command !== undefined && asking.isShown(command) ? { callId: command as ToolCallId, displayReason: { en: 'Codex wants to run this command' } } : {}),
  }) ?? 'unavailable'
  return outcome === 'allowed-once'
}

/** @returns what to answer the program; undefined: a request it should not make here, so it is refused. */
export async function decide(asking: Asking, method: string, params: Json): Promise<Json | undefined> {
  const item = text(params['itemId'])
  switch (method) {
    case 'item/commandExecution/requestApproval': {
      const network = object(params['networkApprovalContext'])
      const command = asking.command(text(params['command']))
      const reason = text(network['host']) !== '' ? `Codex wants to reach ${text(network['host'])}`
        : command !== '' ? `Codex wants to run: ${command}` : `Codex wants to go on with a command${text(params['reason']) === '' ? '' : `: ${text(params['reason'])}`}`
      return { decision: await may(asking, 'Bash', reason, command === '' ? undefined : item) ? 'accept' : 'decline' }
    }
    case 'item/fileChange/requestApproval': {
      // With read only, Codex changes no files at all.
      if (asking.access.mode === 'read-only') return { decision: 'decline' }
      const root = text(params['grantRoot'])
      const reason = `Codex wants to change ${asking.files(item).join(', ') || 'files'}${root === '' ? '' : `, and to write under ${root}`}`
      return { decision: await may(asking, 'Edit', reason) ? 'accept' : 'decline' }
    }
    case 'item/permissions/requestApproval': {
      const wanted = object(params['permissions'])
      const network = object(wanted['network'])
      const files = object(wanted['fileSystem'])
      const writes = [...(Array.isArray(files['write']) ? files['write'].map(String) : []), ...rows(files['entries']).filter(entry => entry['access'] === 'write').map(entry => JSON.stringify(entry['path']))]
      const what = [network['enabled'] === true ? 'the network' : '', writes.length === 0 ? '' : `writing to ${writes.join(', ')}`].filter(part => part !== '').join(' and ')
      const isAllowed = !(asking.access.mode === 'read-only' && writes.length > 0)
        && await may(asking, 'Bash', `Codex asks for ${what || 'more access'}${text(params['reason']) === '' ? '' : `: ${text(params['reason'])}`}`)
      const permissions = isAllowed ? Object.fromEntries(Object.entries(wanted).filter(([, value]) => value !== null)) : {}
      return { permissions, scope: 'turn' }
    }
    case 'item/tool/requestUserInput':
      return ask(asking, rows(params['questions']))
    case 'mcpServer/elicitation/request': {
      // Only "may I use this tool?" of an MCP server; a form or a page to open cannot be shown here.
      const isTool = object(params['_meta'])['codex_approval_kind'] === 'mcp_tool_call'
      const isAllowed = isTool && await may(asking, `mcp__${text(params['serverName'])}`, `Codex wants to use a tool of ${text(params['serverName'])}. ${text(params['message'])}`)
      return { action: isAllowed ? 'accept' : 'decline', content: isAllowed ? {} : null, _meta: null }
    }
    case 'applyPatchApproval':
    case 'execCommandApproval':
      return { decision: 'denied' }
    default:
      return undefined
  }
}

/** A question nobody can see or answer gets an empty answer. */
async function ask(asking: Asking, questions: Json[]): Promise<Json> {
  const none = { answers: {} }
  const service = asking.ctx.get('userQuestions')
  // A secret does not belong in a chat.
  const open = questions.filter(question => question['isSecret'] !== true)
  if (service === undefined || open.length === 0) return none
  try {
    const { answers } = await service.ask({
      agent: asking.agent,
      signal: asking.signal,
      questions: open.map(question => ({
        id: text(question['id']),
        question: text(question['question']),
        ...(text(question['header']) === '' ? {} : { header: text(question['header']) }),
        options: rows(question['options']).map(option => ({ label: text(option['label']), ...(text(option['description']) === '' ? {} : { description: text(option['description']) }) })),
        multiSelect: false,
      })),
    })
    return { answers: Object.fromEntries(answers.map(answer => [answer.id, { answers: [...answer.selected, ...(answer.custom === undefined ? [] : [answer.custom])] }])) }
  } catch {
    return none
  }
}
