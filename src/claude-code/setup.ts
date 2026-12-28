/** What a person sets up for Claude Code, and what the program says about itself. */
import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type { CredentialRef } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-settings'
import { PROVIDER } from '../adapter.ts'
import { SetupError } from '../setup.ts'
import type { AgentChanges, AgentSetup, AgentStatus, BrainModel } from '../types.ts'
import { object, text } from './json.ts'
import { readModels } from './models.ts'
import { run, type ClaudeConfig } from './program.ts'
import { createSignIn } from './sign-in.ts'

/** Its own name: `ANTHROPIC_API_KEY` may hold the key of the harness's own models, and Claude Code would leave the person's plan for it. */
export const KEY_NAME = 'CLI_AGENTS_CLAUDE_API_KEY'
const KEY_REF = KEY_NAME as CredentialRef

const STATE_MS = 30_000
const MODELS_MS = 60 * 60_000
const WAIT_MS = 15_000
const PLANS: Readonly<Record<string, string>> = { pro: 'Pro', max: 'Max', team: 'Team', enterprise: 'Enterprise' }
const INSTALL = process.platform === 'win32' ? 'irm https://claude.ai/install.ps1 | iex' : 'curl -fsSL https://claude.ai/install.sh | bash'

/** The row's config as written; the loader hands the changeable fields over as references. */
export type Field<T> = T | { get(): T }
export interface ClaudeSettings {
  command?: Field<string | undefined>
  model?: Field<string | undefined>
  enabled?: Field<boolean | undefined>
  env?: Record<string, string>
}

export const read = <T>(field: Field<T>): T =>
  typeof field === 'object' && field !== null && 'get' in field && typeof field.get === 'function' ? field.get() : field as T

async function look(ctx: Context, config: ClaudeConfig): Promise<AgentStatus> {
  const version = await run(ctx, config, ['--version'], WAIT_MS)
  if (!version.started || version.code === 127) return { kind: 'not-installed', install: INSTALL }
  if (version.code !== 0) return { kind: 'error', problem: 'The program does not run.' }
  // It ends with 1 when nobody is signed in, so only what it says counts. It also names the email, which stays here.
  const said = await run(ctx, config, ['auth', 'status', '--json'], WAIT_MS)
  let status: Record<string, unknown>
  try { status = object(JSON.parse(said.stdout)) } catch { status = {} }
  if (status['loggedIn'] === false) return { kind: 'signed-out' }
  if (status['loggedIn'] !== true) return { kind: 'error', problem: 'The program did not say whether it is signed in.' }
  // A key counts before a sign-in.
  if (text(status['authMethod']).startsWith('api_key') || text(status['apiKeySource']) !== '') return { kind: 'signed-in', apiKey: true }
  const plan = PLANS[text(status['subscriptionType']).toLowerCase()]
  return { kind: 'signed-in', ...(plan === undefined ? {} : { plan }) }
}

export function createClaude(ctx: Context, settings: ClaudeSettings, onSaved: () => void) {
  const credentials = () => ctx.get('credentials')

  /** The settings as they are now. An answer keeps what it started with. */
  async function current(): Promise<ClaudeConfig> {
    const command = read(settings.command) || undefined
    const model = read(settings.model) || undefined
    const key = (await credentials()?.resolve(KEY_REF))?.value
    const env = { ...settings.env, ...(key === undefined ? {} : { ANTHROPIC_API_KEY: key }) }
    return { ...(command === undefined ? {} : { command }), ...(model === undefined ? {} : { model }), env }
  }
  /** What is known of a program holds only while it is started the same way. */
  const way = (config: ClaudeConfig): string => JSON.stringify([config.command ?? 'claude', config.env])

  let models: { way: string; at: number; rows?: BrainModel[]; list: Promise<BrainModel[]> } | undefined
  function listModels(config: ClaudeConfig) {
    if (models === undefined || models.way !== way(config) || Date.now() - models.at > MODELS_MS) {
      const list = readModels(ctx, config)
      const made: NonNullable<typeof models> = { way: way(config), at: Date.now(), list }
      models = made
      list.then((rows) => { made.rows = rows }, () => { if (models === made) models = undefined })
    }
    return models
  }

  let known: { way: string; at: number; status?: AgentStatus; checking?: Promise<void> } | undefined
  function refresh(config: ClaudeConfig): Promise<void> {
    if (known === undefined || known.way !== way(config)) known = { way: way(config), at: 0 }
    const entry = known
    entry.checking ??= look(ctx, config)
      .catch((): AgentStatus => ({ kind: 'error', problem: 'The program could not be asked.' }))
      .then((status) => { entry.status = status; entry.at = Date.now(); delete entry.checking })
    return entry.checking
  }

  const modelsChanged = (): void => { ctx.emit('llm/models-updated', PROVIDER) }
  async function check(): Promise<void> {
    known = undefined
    models = undefined
    await refresh(await current())
    modelsChanged()
  }
  async function signedIn(): Promise<boolean> {
    await check()
    return known?.status?.kind === 'signed-in'
  }

  const signIn = createSignIn(ctx, current, signedIn)
  const row = (): string | undefined => ctx.fiber.entry?.options.id

  async function save(changes: AgentChanges): Promise<void> {
    const forms = ctx.get('settings')
    const id = row()
    if (forms === undefined || id === undefined) throw new SetupError(409, 'Settings cannot be changed here. Use cordis.patch.yml.')
    const ops: Parameters<typeof forms.mutate>[1][number][] = []
    /** A value that is the default is taken out, not written. */
    const put = (field: string, value: string | boolean | undefined): void => {
      ops.push(value === undefined ? { op: 'unset', path: [field] } : { op: 'set', path: [field], value })
    }
    if (changes.enabled !== undefined) put('enabled', changes.enabled ? undefined : false)
    if (changes.model !== undefined) {
      const model = changes.model?.trim() ?? ''
      if (model !== '' && !/^\S{1,200}$/.test(model)) throw new SetupError(400, 'That is not a model name.')
      put('model', model === '' ? undefined : model)
    }
    if (changes.command !== undefined) {
      const command = changes.command?.trim() ?? ''
      if (command !== '' && !isAbsolute(command) && !/^[\w.+-]+$/.test(command)) {
        throw new SetupError(400, 'Give a program name or a full path, without anything after it.', 'bad-command')
      }
      put('command', command === '' || command === 'claude' ? undefined : command)
    }
    if (ops.length === 0) return
    // A sign-in of the program that was chosen before is no use any more.
    if (changes.command !== undefined) await signIn.cancel()
    await forms.mutate(id, ops)
    onSaved()
    if (changes.command !== undefined) modelsChanged()
  }

  async function writeKey(key: string | undefined): Promise<void> {
    const store = credentials()
    if (store === undefined) throw new SetupError(409, 'A key cannot be kept here.')
    if (!(await store.describe(KEY_REF)).writable) throw new SetupError(409, 'The key is set outside this page.')
    await (key === undefined ? store.unset(KEY_REF) : store.set(KEY_REF, key))
    models = undefined
    modelsChanged()
  }

  const setup: AgentSetup = {
    id: 'claude-code',
    name: 'Claude Code',
    async state() {
      const config = await current()
      if (known === undefined || known.way !== way(config) || (known.checking === undefined && Date.now() - known.at > STATE_MS)) void refresh(config)
      const status: AgentStatus = known!.status ?? { kind: 'checking' }
      const offered = status.kind === 'signed-in' || status.kind === 'signed-out' ? listModels(config) : undefined
      const key = await credentials()?.describe(KEY_REF)
      const view = signIn.view()
      return {
        status,
        ...(status.kind === 'checking' || (offered !== undefined && offered.rows === undefined) ? { pending: true } : {}),
        enabled: read(settings.enabled) !== false,
        model: config.model ?? null,
        models: offered?.rows ?? [],
        command: config.command ?? null,
        program: 'claude',
        ...(key === undefined ? {} : { key: { saved: key.configured, locked: !key.writable } }),
        ...(view === undefined ? {} : { signIn: view }),
        canSave: ctx.get('settings') !== undefined && row() !== undefined,
      }
    },
    check,
    save,
    async setKey(given) {
      const key = given.trim()
      if (!/^\S{1,1000}$/.test(key)) throw new SetupError(400, 'That is not a key.', 'bad-key')
      await writeKey(key)
    },
    removeKey: () => writeKey(undefined),
    signIn: { start: () => signIn.start(), code: code => signIn.code(code), cancel: () => signIn.cancel() },
  }

  return { setup, current, models: async () => listModels(await current()).list, stop: () => signIn.cancel() }
}
