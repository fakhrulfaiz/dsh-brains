/** The models Claude Code offers, asked from the program itself. No message is sent, so it costs nothing. */
import { tmpdir } from 'node:os'
import type { Context } from '@deepseek-ai/cordis'
import type { BrainModel } from '../types.ts'
import { object, rows, text, type Json } from './json.ts'
import { start, type ClaudeConfig } from './program.ts'

const WAIT_MS = 20_000
/** Without the person's hooks and MCP servers, and without a session file. */
const ARGS = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--strict-mcp-config', '--settings', JSON.stringify({ disableAllHooks: true })]

/** "Opus 5.6 · For complex work": the words before the dot name the model in full where its name says only "Opus". */
function nameOf(row: Json): string {
  const name = text(row['displayName']) || text(row['value'])
  const lead = text(row['description']).split(' · ')[0] ?? ''
  return lead.startsWith(`${name} `) && lead.length <= 40 ? lead : name
}

export async function readModels(ctx: Context, config: ClaudeConfig): Promise<BrainModel[]> {
  const program = start(ctx, config, ARGS, tmpdir(), AbortSignal.timeout(WAIT_MS))
  try {
    program.send({ type: 'control_request', request_id: 'models', request: { subtype: 'initialize', hooks: null } })
    for await (const frame of program.frames) {
      const response = object(frame['response'])
      if (frame['type'] !== 'control_response' || response['request_id'] !== 'models') continue
      return rows(object(response['response'])['models'])
        .filter(row => text(row['value']) !== '' && row['value'] !== 'default')
        .map(row => ({ id: text(row['value']), name: nameOf(row) }))
    }
    throw new Error('Claude Code did not say which models it offers')
  } finally {
    program.endInput()
    program.stop()
    await program.over
  }
}
