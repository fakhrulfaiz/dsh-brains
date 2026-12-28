/** Claude Code's connector with the pretend `claude` program, started as a real process. */
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type { SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess'
import { apply } from '../src/claude-code/index.ts'
import type { Brain, BrainEnd, BrainQuestion, BrainStep } from '../src/index.ts'

const PRETEND = fileURLToPath(new URL('claude.mjs', import.meta.url))

export function setup(mode: string, services: Record<string, unknown> = {}, command?: string) {
  let brain!: Brain
  const all: Record<string, unknown> = { sandboxPolicy: { resolve: () => ({ mode }) }, workingDirectory: { get: () => tmpdir() }, ...services }
  const ctx = {
    effect: (run: () => unknown) => { run() },
    on: () => undefined,
    inject: () => undefined,
    fiber: {},
    get: (name: string) => all[name],
    brains: { register: (given: Brain) => { brain = given; return () => undefined } },
    agents: { get: (id: string) => ({ id, session: { header: {} } }) },
    subprocess: {
      spawn({ argv, cwd, env, signal }: SubprocessSpawnSpec) {
        const args = command === undefined ? [PRETEND, ...argv.slice(1)] : argv.slice(1)
        const child = spawn(command ?? process.execPath, args, { cwd, env: { ...process.env, CLAUDECODE: '1', ...env } })
        signal?.addEventListener('abort', () => { child.kill() })
        return {
          stdin: child.stdin, stdout: child.stdout, stderr: child.stderr, terminate: () => { child.kill() },
          done: new Promise((resolve, reject) => { child.once('error', reject); child.once('close', (exitCode, by) => { resolve({ exitCode, signal: by }) }) }),
        }
      },
    },
  }
  apply(ctx as unknown as Context, { env: { ANTHROPIC_API_KEY: 'k' } })
  const steps: BrainStep[] = []
  const sessions: string[] = []
  const ask = (text: string, more: Partial<BrainQuestion> = {}): Promise<BrainEnd> =>
    brain.answer({ chat: 'chat-1', text, signal: new AbortController().signal, ...more }, { step: (step) => { steps.push(step) }, session: (id) => { sessions.push(id) } })
  return { brain, ask, steps, sessions }
}

