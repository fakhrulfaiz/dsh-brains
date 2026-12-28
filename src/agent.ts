/**
 * What every agent's plugin does the same way: it registers the agent while it is switched on, keeps the person's settings
 * and API key, and remembers for a while what the program said. Knows no particular agent.
 */
import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type { CredentialRef } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-settings'
import z from '@deepseek-ai/schemastery'
import { PROVIDER } from './adapter.ts'
import type {} from './index.ts'
import { SetupError } from './setup.ts'
import type { AgentChanges, AgentSetup, AgentState, AgentStatus, Brain, BrainModel } from './types.ts'

const STATE_MS = 30_000
const MODELS_MS = 60 * 60_000

/** The row's config as written; the loader hands the changeable fields over as references. */
export type Field<T> = T | { get(): T }
export interface AgentSettings {
  command?: Field<string | undefined>
  model?: Field<string | undefined>
  enabled?: Field<boolean | undefined>
  env?: Record<string, string>
}

/** The settings as one start of the program takes them. */
export interface AgentConfig {
  /** The program, when it is not the usual one on the PATH. */
  command?: string
  /** Used when a chat names no model; default: what the program itself uses. */
  model?: string
  /** More environment for the program: the harness keeps keys of its own environment from it. */
  env?: Record<string, string>
}

export const read = <T>(field: Field<T>): T =>
  typeof field === 'object' && field !== null && 'get' in field && typeof field.get === 'function' ? field.get() : field as T

/** The volatile fields change without a restart, so a running answer goes on. */
export const settingsSchema = (): z => z.object({
  command: z.string().volatile(),
  model: z.string().volatile(),
  enabled: z.boolean().default(true).volatile(),
  env: z.dict(z.string()),
}) as never

/** @returns the link when it is an https page on one of the maker's `hosts` or below them, else undefined. */
export function safeLink(value: string, hosts: readonly string[]): string | undefined {
  const url = URL.parse(value)
  if (url === null || url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '') return undefined
  return hosts.some(host => url.hostname === host || url.hostname.endsWith(`.${host}`)) ? url.href : undefined
}

export interface SignIn {
  view(): AgentState['signIn']
  start(): Promise<void>
  /** Only for a sign-in whose page gives a code. */
  code?(code: string): Promise<void>
  cancel(): Promise<void>
}

export interface AgentProgram<C extends AgentConfig> {
  id: string
  name: string
  /** The usual program, such as `claude`. */
  program: string
  /** It sees the pictures of a question. */
  takesImages?: boolean
  /** The name of the API key in the harness's credentials, and the variable that hands it to the program. */
  key: { name: string; variable: string }
  answer(config: C, ...rest: Parameters<Brain['answer']>): ReturnType<Brain['answer']>
  /** Asks the program how it is doing, without a paid call. */
  look(config: C): Promise<AgentStatus>
  models(config: C): Promise<BrainModel[]>
  signIn(config: () => Promise<C>, signedIn: () => Promise<boolean>): SignIn
}

/** The whole plugin of one agent; `ctx` needs `brains`. */
export function mountAgent<C extends AgentConfig>(ctx: Context, settings: AgentSettings, agent: AgentProgram<C>): void {
  let off: (() => void) | undefined
  /** Switched off, it is not in the model menu. */
  const sync = (): void => {
    if (read(settings.enabled) === false) {
      off?.()
      off = undefined
    } else {
      off ??= ctx.brains.register({
        id: agent.id,
        name: agent.name,
        ...(agent.takesImages === true ? { takesImages: true } : {}),
        models: async () => listModels(await current()).list,
        answer: async (question, out) => agent.answer(await current(), question, out),
      }, { isDefault: true })
    }
  }

  const credentials = () => ctx.get('credentials')
  const keyRef = agent.key.name as CredentialRef

  /** The settings as they are now. An answer keeps what it started with. */
  async function current(): Promise<C> {
    const command = read(settings.command) || undefined
    const model = read(settings.model) || undefined
    const key = (await credentials()?.resolve(keyRef))?.value
    const env = { ...settings.env, ...(key === undefined ? {} : { [agent.key.variable]: key }) }
    return { ...(command === undefined ? {} : { command }), ...(model === undefined ? {} : { model }), env } as C
  }
  /** What is known of a program holds only while it is started the same way. */
  const way = (config: C): string => JSON.stringify([config.command ?? agent.program, config.env])

  let models: { way: string; at: number; rows?: BrainModel[]; list: Promise<BrainModel[]> } | undefined
  function listModels(config: C) {
    if (models === undefined || models.way !== way(config) || Date.now() - models.at > MODELS_MS) {
      const list = agent.models(config)
      const made: NonNullable<typeof models> = { way: way(config), at: Date.now(), list }
      models = made
      list.then((rows) => { made.rows = rows }, () => { if (models === made) models = undefined })
    }
    return models
  }

  let known: { way: string; at: number; status?: AgentStatus; checking?: Promise<void> } | undefined
  function refresh(config: C): Promise<void> {
    if (known === undefined || known.way !== way(config)) known = { way: way(config), at: 0 }
    const entry = known
    entry.checking ??= agent.look(config)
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

  const signIn = agent.signIn(current, signedIn)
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
      put('command', command === '' || command === agent.program ? undefined : command)
    }
    if (ops.length === 0) return
    // A sign-in of the program that was chosen before is no use any more.
    if (changes.command !== undefined) await signIn.cancel()
    await forms.mutate(id, ops)
    sync()
    if (changes.command !== undefined) modelsChanged()
  }

  async function writeKey(key: string | undefined): Promise<void> {
    const store = credentials()
    if (store === undefined) throw new SetupError(409, 'A key cannot be kept here.')
    if (!(await store.describe(keyRef)).writable) throw new SetupError(409, 'The key is set outside this page.')
    await (key === undefined ? store.unset(keyRef) : store.set(keyRef, key))
    models = undefined
    modelsChanged()
  }

  const setup: AgentSetup = {
    id: agent.id,
    name: agent.name,
    async state() {
      const config = await current()
      if (known === undefined || known.way !== way(config) || (known.checking === undefined && Date.now() - known.at > STATE_MS)) void refresh(config)
      const status: AgentStatus = known!.status ?? { kind: 'checking' }
      const offered = status.kind === 'signed-in' || status.kind === 'signed-out' ? listModels(config) : undefined
      const key = await credentials()?.describe(keyRef)
      const view = signIn.view()
      return {
        status,
        // A sign-in with a code to type ends by itself, so the page has to keep looking.
        ...(status.kind === 'checking' || (offered !== undefined && offered.rows === undefined) || view?.showCode !== undefined ? { pending: true } : {}),
        enabled: read(settings.enabled) !== false,
        model: config.model ?? null,
        models: offered?.rows ?? [],
        command: config.command ?? null,
        program: agent.program,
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
    signIn: {
      start: () => signIn.start(),
      ...(signIn.code === undefined ? {} : { code: (code: string) => signIn.code!(code) }),
      cancel: () => signIn.cancel(),
    },
  }

  ctx.effect(() => {
    sync()
    return () => { off?.(); off = undefined }
  }, `${agent.name} as an agent`)
  ctx.effect(() => () => signIn.cancel(), `${agent.name} sign-in`)
  // A change made in the YAML file.
  ctx.on('loader/volatile-update' as never, sync as never)
  ctx.inject(['cliAgents'], (child) => { child.effect(() => child.cliAgents.register(setup)) })
  // The plugin has its own page.
  ctx.inject(['settings'], (child) => { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber)) })
}
