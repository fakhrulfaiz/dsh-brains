/** Settings > CLI agents: one card for each agent the server can set up. It knows no particular agent. */
import { createElement, useCallback, useEffect, useState, type ComponentType, type FormEvent, type ReactNode } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import {
  Button, IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, IconCopyOutlineRegular, IconRefreshOutlineRegular,
  IconTerminalOutlineMedium, Input, Menu, StateDot, Switch, Tooltip, writeClipboard, type StateDotState,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { AgentStatus } from '../types.ts'
import type { AgentRow } from '../web.ts'
import { en, NS, zh, type Key } from './locales.ts'
import { CSS } from './style.ts'

type Translate = (key: Key, values?: Record<string, string | number>) => string
/** Why it did not work, in words; nothing when it did. */
type Send = (request: Record<string, unknown>) => Promise<string | undefined>

const address = (path: string): string => new URL(path, document.baseURI).href

async function fetchAgents(): Promise<AgentRow[]> {
  const response = await fetch(address('api/cli-agents/state'), { credentials: 'same-origin' })
  if (!response.ok) throw new Error(String(response.status))
  const { agents } = await response.json() as { agents?: AgentRow[] }
  if (!Array.isArray(agents)) throw new Error('not the state')
  return agents
}

const known = (t: Translate, code: string | undefined): string | undefined => code !== undefined && Object.hasOwn(en, code) ? t(code as Key) : undefined

const DOTS: Record<AgentStatus['kind'], StateDotState> = { checking: 'ongoing', 'not-installed': 'idle', 'signed-out': 'warning', 'signed-in': 'done', error: 'error' }

function statusWords(t: Translate, status: AgentStatus): string {
  if (status.kind === 'checking') return t('checking')
  if (status.kind === 'not-installed') return t('notInstalled')
  if (status.kind === 'signed-out') return t('signedOut')
  if (status.kind === 'error') return status.problem
  const how = status.apiKey === true ? t('apiKey') : status.plan === undefined ? undefined : t('plan', { plan: status.plan })
  return how === undefined ? t('signedIn') : `${t('signedIn')} · ${how}`
}

function IconButton({ label, icon, disabled, onClick }: { label: string; icon: ReactNode; disabled?: boolean; onClick(): void }): ReactNode {
  return (
    <Tooltip label={label} side="top" portal>
      <Button size="sm" className="cla-icon" aria-label={label} disabled={disabled} icon={icon} onClick={onClick} />
    </Tooltip>
  )
}

interface PartProps {
  t: Translate
  agent: AgentRow
  send: Send
  /** Sends and shows what went wrong on the card. */
  act(request: Record<string, unknown>): Promise<boolean>
  busy: boolean
}

function CopyButton({ t, text }: { t: Translate; text: string }): ReactNode {
  const [isCopied, setCopied] = useState(false)
  return <IconButton label={t(isCopied ? 'copied' : 'copy')} icon={<IconCopyOutlineRegular size={16} />} onClick={() => { void writeClipboard(text).then((done) => { setCopied(done !== false) }) }} />
}

function Install({ t, command }: { t: Translate; command: string }): ReactNode {
  return (
    <div className="cla-row">
      <code className="cla-code">{command}</code>
      <CopyButton t={t} text={command} />
    </div>
  )
}

function SignIn({ t, agent, send }: PartProps): ReactNode {
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [isWaiting, setWaiting] = useState(false)
  const url = agent.signIn?.url
  const showCode = agent.signIn?.showCode
  const cancel = (
    <Button size="sm" variant="outline" onClick={() => { setError(''); void send({ action: 'sign-in-cancel' }) }}>{t('cancel')}</Button>
  )
  const problem = error !== '' ? error : agent.signIn?.problem === undefined ? '' : known(t, agent.signIn.problem) ?? t('signInFailed')

  const request = async (body: Record<string, unknown>): Promise<boolean> => {
    setWaiting(true)
    setError('')
    const refusal = await send(body)
    setWaiting(false)
    setError(refusal ?? '')
    return refusal === undefined
  }
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    if (code.trim() === '' || isWaiting) return
    void request({ action: 'sign-in-code', code }).then((done) => { if (done) setCode('') })
  }

  return (
    <>
      {url === undefined ? (
        <div>
          <Button size="sm" variant="primary" disabled={isWaiting} onClick={() => { setCode(''); void request({ action: 'sign-in' }) }}>{t(isWaiting ? 'starting' : 'signIn')}</Button>
        </div>
      ) : showCode !== undefined ? (
        <>
          <div><a className="cla-link" href={url} target="_blank" rel="noopener noreferrer">{t('openPage')}</a></div>
          <div className="cla-dim">{t('typeCode')}</div>
          <div className="cla-row">
            <code className="cla-device">{showCode}</code>
            <CopyButton t={t} text={showCode} />
            {cancel}
          </div>
        </>
      ) : (
        <>
          <div><a className="cla-link" href={url} target="_blank" rel="noopener noreferrer">{t('openPage')}</a></div>
          <form className="cla-row" onSubmit={submit}>
            <Input className="cla-grow" aria-label={t('code')} placeholder={t('code')} value={code} autoComplete="off" spellCheck={false} onChange={(event) => { setCode(event.target.value) }} />
            <Button size="sm" variant="primary" type="submit" disabled={code.trim() === '' || isWaiting}>{t('continue')}</Button>
            {cancel}
          </form>
        </>
      )}
      {problem === '' ? null : <p className="cla-error" role="alert">{problem}</p>}
    </>
  )
}

function Model({ t, agent, act, busy }: PartProps): ReactNode {
  const [isOpen, setOpen] = useState(false)
  const same = t('sameModel', { name: agent.name })
  // One chosen in the YAML file may not be among those the program lists.
  const listed = agent.model === null || agent.models.some(model => model.id === agent.model) ? agent.models : [...agent.models, { id: agent.model, name: agent.model }]
  const chosen = listed.find(model => model.id === agent.model)?.name ?? same
  return (
    <div className="cla-row">
      <span className="cla-label">{t('model')}</span>
      <Menu
        open={isOpen} portal selectedId={agent.model ?? ''} onClose={() => { setOpen(false) }}
        items={[{ id: '', label: same }, ...listed.map(model => ({ id: model.id, label: model.name }))]}
        onSelect={(id) => { setOpen(false); void act({ action: 'save', model: id === '' ? null : id }) }}
        anchor={(
          <button type="button" className="cla-select" aria-label={`${t('model')}: ${chosen}`} aria-haspopup="menu" aria-expanded={isOpen} disabled={busy || !agent.canSave} onClick={() => { setOpen(!isOpen) }}>
            {chosen}<IconChevronDownOutlineRegular size={14} />
          </button>
        )}
      />
    </div>
  )
}

function Program({ t, agent, act, busy }: PartProps): ReactNode {
  const [draft, setDraft] = useState<string>()
  const saved = agent.command ?? ''
  const value = draft ?? saved
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    if (value.trim() !== saved) void act({ action: 'save', command: value.trim() === '' ? null : value }).then((done) => { if (done) setDraft(undefined) })
  }
  return (
    <form className="cla-row" onSubmit={submit}>
      <span className="cla-label">{t('program')}</span>
      <Input className="cla-grow" aria-label={t('program')} placeholder={agent.program} value={value} disabled={!agent.canSave} autoComplete="off" spellCheck={false} onChange={(event) => { setDraft(event.target.value) }} />
      {value.trim() === saved ? null : <Button size="sm" variant="primary" type="submit" disabled={busy}>{t('save')}</Button>}
    </form>
  )
}

function ApiKey({ t, agent, act, busy }: PartProps): ReactNode {
  const [value, setValue] = useState('')
  const [isReplacing, setReplacing] = useState(false)
  const key = agent.key!
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    if (value.trim() === '') return
    void act({ action: 'set-key', key: value }).then((done) => { if (done) { setValue(''); setReplacing(false) } })
  }
  const label = <span className="cla-label">{t('key')}</span>
  if (key.locked || (key.saved && !isReplacing)) {
    return (
      <div className="cla-row">
        {label}
        <span className="cla-grow">{t(key.locked ? 'setOutside' : 'saved')}</span>
        {key.locked ? null : (
          <>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => { setReplacing(true) }}>{t('replace')}</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => { void act({ action: 'remove-key' }) }}>{t('remove')}</Button>
          </>
        )}
      </div>
    )
  }
  return (
    <form className="cla-row" onSubmit={submit}>
      {label}
      <Input className="cla-grow" type="password" aria-label={t('key')} value={value} autoComplete="new-password" autoFocus={isReplacing} onChange={(event) => { setValue(event.target.value) }} />
      <Button size="sm" variant="primary" type="submit" disabled={busy || value.trim() === ''}>{t('save')}</Button>
      {isReplacing ? <Button size="sm" variant="outline" onClick={() => { setValue(''); setReplacing(false) }}>{t('cancel')}</Button> : null}
    </form>
  )
}

function Card({ t, agent, send }: { t: Translate; agent: AgentRow; send: Send }): ReactNode {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [isMore, setMore] = useState(false)
  const act = async (request: Record<string, unknown>): Promise<boolean> => {
    setBusy(true)
    setError('')
    const refusal = await send(request)
    setError(refusal ?? '')
    setBusy(false)
    return refusal === undefined
  }
  const own: Send = request => send({ ...request, agent: agent.id })
  const part: PartProps = { t, agent, send: own, act: request => act({ ...request, agent: agent.id }), busy }
  const { status } = agent
  const Fold = isMore ? IconChevronDownOutlineRegular : IconChevronRightOutlineRegular

  return (
    <section className="cla-card" aria-label={agent.name}>
      <div className="cla-head">
        <h3 className="cla-name">{agent.name}</h3>
        <Switch checked={agent.enabled} label={t('use', { name: agent.name })} disabled={busy || !agent.canSave} onChange={(enabled) => { void part.act({ action: 'save', enabled }) }} />
      </div>
      <div className="cla-status">
        <StateDot state={DOTS[status.kind]} />
        <span role="status">{statusWords(t, status)}</span>
        {status.kind === 'checking' || status.kind === 'signed-in' ? null : (
          <IconButton label={t('checkAgain')} icon={<IconRefreshOutlineRegular size={16} />} disabled={busy} onClick={() => { void part.act({ action: 'check' }) }} />
        )}
      </div>
      {status.kind === 'not-installed' ? <Install t={t} command={status.install} /> : null}
      {status.kind === 'signed-out' ? <SignIn {...part} /> : null}
      {status.kind === 'signed-in' ? <Model {...part} /> : null}
      <button type="button" className="cla-fold" aria-expanded={isMore} onClick={() => { setMore(!isMore) }}>
        <Fold size={14} />{t(agent.key === undefined ? 'moreProgram' : 'more')}
      </button>
      {!isMore ? null : (
        <div className="cla-more">
          <Program {...part} />
          {agent.key === undefined ? null : <ApiKey {...part} />}
        </div>
      )}
      {error === '' ? null : <p className="cla-error" role="alert">{error}</p>}
    </section>
  )
}

export function CliAgentsSection({ t }: { t: Translate }): ReactNode {
  const [agents, setAgents] = useState<AgentRow[]>()
  const [isFailed, setFailed] = useState(false)

  const load = useCallback(async (): Promise<void> => {
    try {
      setAgents(await fetchAgents())
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [])

  // Sooner while something is being found out; else a sign-in in a terminal still shows up.
  const wait = agents?.some(agent => agent.pending === true) === true ? 1_000 : 15_000
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) void load() }, wait)
    return () => { clearInterval(timer) }
  }, [load, wait])

  const send = useCallback<Send>(async (request) => {
    let refusal: string | undefined
    try {
      const response = await fetch(address('api/cli-agents/action'), {
        method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request),
      })
      if (!response.ok) {
        const body = await response.json().catch(() => ({})) as { error?: string; code?: string }
        refusal = known(t, body.code) ?? body.error ?? t('didNotWork')
      }
    } catch {
      refusal = t('didNotWork')
    }
    await load()
    return refusal
  }, [load, t])

  return (
    <div className="cla-page">
      <h2 className="cla-title">{t('title')}</h2>
      {isFailed ? <div className="cla-row"><span className="cla-error" role="alert">{t('failed')}</span><Button size="sm" variant="outline" onClick={() => { void load() }}>{t('retry')}</Button></div>
        : agents === undefined ? <span className="cla-dim">{t('loading')}</span> : null}
      {agents?.map(agent => <Card key={agent.id} t={t} agent={agent} send={send} />)}
    </div>
  )
}

/** What this file uses of the page's services. */
interface Host {
  effect(run: () => () => void): void
  locale: { register(namespace: string, dictionaries: unknown): () => void; bind(namespace: string): Translate }
  slots: {
    inject(slot: string, work: () => unknown): (() => void) | undefined
    register(options: Record<string, unknown>, component: ComponentType<never>): unknown
  }
}

/** The page appears only where the server has its routes: a host may load the core alone. */
export function settingsPage(ctx: Context): void {
  const host = ctx as unknown as Host
  host.effect(() => {
    let isGone = false
    const off: Array<(() => void) | undefined> = []
    void fetchAgents().then((agents) => {
      if (isGone || agents.length === 0) return
      const style = document.createElement('style')
      style.textContent = CSS
      document.head.append(style)
      off.push(() => { style.remove() }, host.locale.register(NS, { en, zh }))
      const t = host.locale.bind(NS)
      const Section = ({ t: live }: { t: Translate }): ReactNode => createElement(CliAgentsSection, { t: live })
      off.push(host.slots.inject('settings.section', () => host.slots.register({
        name: 'settings.section', id: 'cli-agents', order: 11, locale: NS, label: () => t('title'),
      }, Section as ComponentType<never>)))
      const Icon = ({ size }: { size: number }): ReactNode => createElement(IconTerminalOutlineMedium, { size })
      off.push(host.slots.inject('settings.section.icon', () => host.slots.register({ name: 'settings.section.icon', id: 'cli-agents' }, Icon as ComponentType<never>)))
    }).catch(() => undefined)
    return () => {
      isGone = true
      for (const dispose of off.reverse()) dispose?.()
    }
  })
}
