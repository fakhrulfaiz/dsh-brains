/** The models Codex offers, asked from the program itself. No message is sent, so it costs nothing. */
import { tmpdir } from 'node:os'
import type { Context } from '@deepseek-ai/cordis'
import type { BrainModel } from '../types.ts'
import { rows, text } from '../json.ts'
import { connect, type CodexConfig } from './program.ts'

const WAIT_MS = 20_000

export async function readModels(ctx: Context, config: CodexConfig): Promise<BrainModel[]> {
  const server = connect(ctx, config, tmpdir(), AbortSignal.timeout(WAIT_MS))
  try {
    await server.hello()
    const found: BrainModel[] = []
    let cursor = ''
    for (let page = 0; page < 10; page++) {
      const answer = await server.ask('model/list', cursor === '' ? {} : { cursor })
      found.push(...rows(answer['data'])
        .filter(row => row['hidden'] !== true && text(row['id']) !== '')
        .map(row => ({ id: text(row['id']), name: text(row['displayName']) || text(row['id']) })))
      cursor = text(answer['nextCursor'])
      if (cursor === '') break
    }
    if (found.length === 0) throw new Error('Codex did not say which models it offers')
    return found
  } finally {
    await server.end()
  }
}
