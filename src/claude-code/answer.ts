/** One question to Claude Code. */
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-working-directory'
import type { BrainEnd, BrainOut, BrainQuestion, BrainUsage } from '../types.ts'
import { object, text, type Json } from './json.ts'
import { decide, permissionArgs } from './permission.ts'
import { start, type ClaudeConfig } from './program.ts'
import { ClaudeSteps } from './steps.ts'

/** After its answer the program has this long to end by itself. */
const END_MS = 10_000

export async function answer(ctx: Context, config: ClaudeConfig, question: BrainQuestion, out: BrainOut): Promise<BrainEnd> {
  const agent = ctx.agents.get(question.chat as SessionId)
  if (agent === undefined) return { ok: false, problem: 'This chat is not open.' }
  const model = question.model ?? config.model
  const session = question.resume ?? randomUUID()
  const program = start(ctx, config, [
    '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-prompt-tool', 'stdio',
    ...(question.resume === undefined ? ['--session-id', session] : ['--resume', session]),
    ...(model === undefined ? [] : ['--model', model]),
    ...permissionArgs(ctx, agent),
  ], ctx.get('workingDirectory')?.get(agent.session) ?? agent.session.header.cwd ?? process.cwd(), question.signal)

  const task = question.earlier === undefined ? question.text : `<earlier-in-this-chat>\n${question.earlier}\n</earlier-in-this-chat>\n\n${question.text}`
  program.send({ type: 'control_request', request_id: 'start', request: { subtype: 'initialize', hooks: null } })
  const content = question.images === undefined ? task : [
    ...question.images.map(image => ({ type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } })),
    ...(task === '' ? [] : [{ type: 'text', text: task }]),
  ]
  program.send({ type: 'user', session_id: '', parent_tool_use_id: null, message: { role: 'user', content } })

  const steps = new ClaudeSteps(step => { out.step(step) })
  const open = new Map<string, AbortController>()
  let result: Json | undefined
  let limit: Json | undefined
  let timer: NodeJS.Timeout | undefined
  try {
    for await (const frame of program.frames) {
      const id = text(frame['request_id'])
      if (frame['type'] === 'control_cancel_request') open.get(id)?.abort()
      else if (frame['type'] === 'control_request') {
        const asked = new AbortController()
        open.set(id, asked)
        const request = object(frame['request'])
        void (request['subtype'] === 'can_use_tool' ? decide(ctx, agent, request, AbortSignal.any([asked.signal, question.signal]), call => steps.isOwn(call)) : Promise.reject(new Error('not supported')))
          .then(response => ({ subtype: 'success', request_id: id, response }), () => ({ subtype: 'error', request_id: id, error: 'This request could not be answered.' }))
          .then((response) => { if (open.delete(id)) program.send({ type: 'control_response', response }) })
      } else if (frame['type'] === 'system' && frame['subtype'] === 'init' && text(frame['session_id']) !== '') out.session(text(frame['session_id']))
      else if (frame['type'] === 'rate_limit_event') {
        const info = object(frame['rate_limit_info'])
        if (info['status'] === 'rejected') limit = info
      } else if (frame['type'] === 'result') {
        result = frame
        program.endInput()
        timer ??= setTimeout(() => { program.stop() }, END_MS)
      } else if (frame['type'] === 'stream_event') {
        // Only what Claude Code itself writes, not its helpers, and not what it thinks.
        const delta = object(object(frame['event'])['delta'])
        if (text(frame['parent_tool_use_id']) === '' && delta['type'] === 'text_delta') out.words?.(text(delta['text']))
      } else steps.read(frame)
    }
  } finally {
    clearTimeout(timer)
    for (const asked of open.values()) asked.abort()
    open.clear()
    if (result === undefined) program.stop()
  }
  const { started, code } = await program.over
  if (result !== undefined && result['subtype'] === 'success' && result['is_error'] !== true) {
    const usage = usageOf(result)
    return { ok: true, answer: text(result['result']), ...(usage === undefined ? {} : { usage }) }
  }
  if (!started || code === 127) return { ok: false, problem: `Claude Code could not be started ("${config.command ?? 'claude'}"). Install it on this computer: https://code.claude.com/docs/en/setup` }
  const said = `${text(result?.['result'])} ${Array.isArray(result?.['errors']) ? result['errors'].map(String).join('; ') : ''} ${program.stderr()}`.trim()
  if (/No conversation found with session ID/i.test(said)) return { ok: false, problem: 'The earlier session of Claude Code is gone.', lost: true }
  if (limit !== undefined || /usage limit|rate limit|limit reached|credit balance|5-hour limit|weekly limit/i.test(said)) return { ok: false, problem: `The usage limit of your Claude account was reached${resetsAt(limit)}.` }
  if (/not logged in|\/login|invalid api key|oauth token has expired|authentication_error|failed to authenticate/i.test(said)) return { ok: false, problem: 'Claude Code is not signed in. Sign in under Settings > CLI agents, or run `claude auth login` on this computer, then try again.' }
  return { ok: false, problem: said === '' ? 'Claude Code stopped before it finished.' : `Claude Code stopped: ${said.slice(0, 500)}` }
}

function resetsAt(limit: Json | undefined): string {
  const at = limit?.['resetsAt']
  return typeof at === 'number' && at > 0 ? `; it resets ${new Date(at * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC` : ''
}

function usageOf(result: Json): BrainUsage | undefined {
  const usage: BrainUsage = { input: 0, output: 0, cached: 0 }
  const count = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
  for (const model of Object.values(object(result['modelUsage'])).map(object)) {
    usage.input += count(model['inputTokens']) + count(model['cacheCreationInputTokens'])
    usage.output += count(model['outputTokens'])
    usage.cached += count(model['cacheReadInputTokens'])
  }
  return usage.input + usage.output + usage.cached === 0 ? undefined : usage
}
