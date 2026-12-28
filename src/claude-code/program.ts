/** The `claude` program, with lines of JSON both ways. */
import type { Context } from '@deepseek-ai/cordis'
import type { SubprocessHandle } from '@deepseek-ai/dsh-subprocess'
import * as shared from '../program.ts'
import type { AgentConfig } from '../agent.ts'

export type { Program } from '../program.ts'

/** `command` defaults to `claude`; `env` may hold `ANTHROPIC_API_KEY`. */
export type ClaudeConfig = AgentConfig

/** Of a Claude Code that this harness itself was started from; with them the program takes itself for a part of that one. */
const OUTER = ['CLAUDECODE', 'CLAUDE_PID', 'CLAUDE_EFFORT', 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_EXECPATH', 'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_BRIDGE_SESSION_ID', 'CLAUDE_CODE_CHILD_NOTES_DIR', 'CLAUDE_CODE_SESSION_ATTENDED', 'CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS']

const launch = (config: ClaudeConfig): shared.Launch =>
  ({ program: config.command ?? 'claude', outer: OUTER, ...(config.env === undefined ? {} : { env: config.env }) })

export const spawn = (ctx: Context, config: ClaudeConfig, args: readonly string[], cwd: string, signal: AbortSignal, env: Record<string, string> = {}): SubprocessHandle =>
  shared.spawn(ctx, launch(config), args, cwd, signal, env)

export const run = (ctx: Context, config: ClaudeConfig, args: readonly string[], ms: number) => shared.run(ctx, launch(config), args, ms)

export const start = (ctx: Context, config: ClaudeConfig, args: readonly string[], cwd: string, signal: AbortSignal) =>
  shared.start(ctx, launch(config), args, cwd, signal)
