/** The `claude` program, started through the harness, with lines of JSON both ways. */
import { tmpdir } from 'node:os'
import { createInterface } from 'node:readline'
import type { Context } from '@deepseek-ai/cordis'
import type { SubprocessHandle } from '@deepseek-ai/dsh-subprocess'
import { frameOf, type Json } from './json.ts'

export interface ClaudeConfig {
  /** The program; default `claude`, found on the PATH. */
  command?: string
  /** Used when a chat names no model; default: what the program itself uses. */
  model?: string
  /** More environment for the program, such as `ANTHROPIC_API_KEY`: the harness keeps keys of its own environment from it. */
  env?: Record<string, string>
}

const GRACE_MS = 5_000
const STDERR_LENGTH = 4_000
const OUTPUT_LENGTH = 16_000
/** Of a Claude Code that this harness itself was started from; with them the program takes itself for a part of that one. */
const OUTER = ['CLAUDECODE', 'CLAUDE_PID', 'CLAUDE_EFFORT', 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_EXECPATH', 'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_BRIDGE_SESSION_ID', 'CLAUDE_CODE_CHILD_NOTES_DIR', 'CLAUDE_CODE_SESSION_ATTENDED', 'CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS']

export interface Program {
  frames: AsyncIterable<Json>
  send(frame: Json): void
  endInput(): void
  /** Resolves when nothing of it runs any more; never rejects. */
  over: Promise<{ started: boolean; code: number | null }>
  stop(): void
  stderr(): string
}

/** The program as every use of it starts: through the harness, without what a Claude Code around this harness put there. */
export function spawn(ctx: Context, config: ClaudeConfig, args: readonly string[], cwd: string, signal: AbortSignal, env: Record<string, string> = {}): SubprocessHandle {
  return ctx.subprocess.spawn({
    argv: [config.command ?? 'claude', ...args], cwd, signal, graceMs: GRACE_MS,
    stdio: { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' },
    env: { ...Object.fromEntries(OUTER.map(name => [name, undefined])), ...config.env, ...env },
  })
}

/** A short command to its end. `started` is false when there is no such program. */
export async function run(ctx: Context, config: ClaudeConfig, args: readonly string[], ms: number): Promise<{ started: boolean; code: number | null; stdout: string }> {
  let stdout = ''
  try {
    const child = spawn(ctx, config, args, tmpdir(), AbortSignal.timeout(ms))
    child.stdin!.on('error', () => undefined).end()
    child.stderr!.on('error', () => undefined).resume()
    child.stdout!.setEncoding('utf8').on('error', () => undefined).on('data', (part: string) => { stdout = (stdout + part).slice(-OUTPUT_LENGTH) })
    const { exitCode } = await child.done
    return { started: true, code: exitCode, stdout }
  } catch {
    return { started: false, code: null, stdout }
  }
}

export function start(ctx: Context, config: ClaudeConfig, args: readonly string[], cwd: string, signal: AbortSignal): Program {
  const child = spawn(ctx, config, args, cwd, signal)
  const over = child.done.then(({ exitCode }) => ({ started: true, code: exitCode }), () => ({ started: false, code: null }))
  let stderr = ''
  child.stdin!.on('error', () => undefined)
  child.stderr!.setEncoding('utf8').on('error', () => undefined).on('data', (part: string) => { stderr = (stderr + part).slice(-STDERR_LENGTH) })
  child.stdout!.on('error', () => undefined)
  const lines = createInterface({ input: child.stdout!, crlfDelay: Infinity })
  return {
    frames: (async function* () {
      for await (const line of lines) {
        const frame = frameOf(line)
        if (frame !== undefined) yield frame
      }
    })(),
    send: (frame) => { if (child.stdin!.writable) child.stdin!.write(`${JSON.stringify(frame)}\n`) },
    endInput: () => { child.stdin!.end() },
    over,
    stop: () => { child.terminate() },
    stderr: () => stderr,
  }
}
