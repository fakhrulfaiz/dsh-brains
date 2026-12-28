// A pretend `codex`: speaks the app-server's lines and does what its message says.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const args = process.argv.slice(2)
const { PRETEND_AUTH = '', PRETEND_THREADS = '', PRETEND_PID = '', PRETEND_LINK, CLI_AGENTS_CODEX_API_KEY: key = null } = process.env
const say = frame => { process.stdout.write(`${JSON.stringify(frame)}\n`) }
const tell = (method, params) => { say({ method, params: { threadId: thread, turnId: 'turn-1', ...params } }) }
const waiting = new Map()
let thread, settings, turnSettings
const may = (method, params) => new Promise((resolve) => {
  const id = `ask-${waiting.size}`
  waiting.set(id, resolve)
  say({ id, method, params: { threadId: thread, turnId: 'turn-1', ...params } })
})
const item = (done, value) => { tell(done ? 'item/completed' : 'item/started', { item: value }) }
const command = (id, text, more = {}) => ({ type: 'commandExecution', id, command: `/bin/bash -lc '${text}'`, status: 'inProgress', aggregatedOutput: null, exitCode: null, ...more })
const usage = (total, last) => { tell('thread/tokenUsage/updated', { tokenUsage: { total, last } }) }
const count = times => ({ inputTokens: 10 * times, cachedInputTokens: 4 * times, outputTokens: 5 * times })

async function turn(input) {
  const task = input[0].text
  let answer = 'Done.'
  tell('turn/started', { turn: { id: 'turn-1' } })
  // What the thread used before this turn must not count.
  usage(count(8), count(1))
  if (task === 'steps') {
    item(true, { type: 'agentMessage', id: 'm1', text: 'I look first.', phase: 'commentary' })
    item(false, command('c1', 'ls')); item(true, command('c1', 'ls', { status: 'completed', aggregatedOutput: 'a.txt\n', exitCode: 0 }))
    const changes = [{ path: '/w/a.txt', kind: { type: 'update', move_path: null }, diff: '@@ -1,2 +1,2 @@\n one\n-two\n+three\n' }, { path: '/w/b.txt', kind: { type: 'add' }, diff: 'new\n' }]
    item(false, { type: 'fileChange', id: 'f1', changes, status: 'inProgress' }); item(true, { type: 'fileChange', id: 'f1', changes, status: 'completed' })
    tell('turn/plan/updated', { plan: [{ step: 'Look', status: 'completed' }, { step: 'Change', status: 'inProgress' }] })
    tell('item/agentMessage/delta', { itemId: 'm2', delta: 'Do' })
    tell('item/agentMessage/delta', { itemId: 'm2', delta: 'ne.' })
    usage(count(9), count(1))
  } else if (task === 'ask') {
    item(false, command('c1', 'curl example.com'))
    const { decision } = await may('item/commandExecution/requestApproval', { itemId: 'c1', command: "/bin/bash -lc 'curl example.com'" })
    item(true, command('c1', 'curl example.com', { status: decision === 'accept' ? 'completed' : 'declined' }))
    const changes = [{ path: '/elsewhere/x', kind: { type: 'add' }, diff: 'x\n' }]
    item(false, { type: 'fileChange', id: 'f1', changes, status: 'inProgress' })
    const file = await may('item/fileChange/requestApproval', { itemId: 'f1' })
    item(true, { type: 'fileChange', id: 'f1', changes, status: file.decision === 'accept' ? 'completed' : 'declined' })
    const more = await may('item/permissions/requestApproval', { itemId: 'p1', permissions: { network: { enabled: true }, fileSystem: null } })
    const question = await may('item/tool/requestUserInput', { itemId: 'q1', questions: [{ id: 'colour', header: 'Colour', question: 'Which?', isSecret: false, options: [{ label: 'Red', description: '' }] }] })
    const tool = await may('mcpServer/elicitation/request', { serverName: 'notes', message: 'Run add?', mode: 'form', _meta: { codex_approval_kind: 'mcp_tool_call' } })
    // One it should never make here: it must still be answered.
    const unknown = await may('item/tool/call', { tool: 'x' })
    answer = JSON.stringify({ decision, file: file.decision, network: more.permissions.network?.enabled ?? false, colour: question.answers.colour?.answers[0] ?? null, tool: tool.action, unknown: unknown.refused })
  } else if (task === 'hang') { item(false, command('c1', 'sleep 99')); return }
  else if (task === 'limit') return tell('turn/completed', { turn: { status: 'failed', error: { message: 'You hit your usage limit.', codexErrorInfo: 'usageLimitExceeded' } } })
  else if (task === 'args') answer = JSON.stringify({ args, settings, turnSettings, input, key, cwd: process.cwd(), nested: process.env.CODEX_THREAD_ID ?? null })
  else if (task.startsWith('<earlier-in-this-chat>')) answer = task
  item(true, { type: 'agentMessage', id: 'm2', text: answer, phase: 'final_answer' })
  tell('turn/completed', { turn: { status: 'completed', error: null } })
}

const account = () => existsSync(PRETEND_AUTH) ? JSON.parse(readFileSync(PRETEND_AUTH, 'utf8')) : null
const known = () => existsSync(PRETEND_THREADS) ? readFileSync(PRETEND_THREADS, 'utf8').split('\n').filter(Boolean) : []

function request(method, params) {
  if (method === 'initialize') return {}
  if (method === 'account/read') return { account: key === null ? account() : null, requiresOpenaiAuth: key === null }
  if (method === 'account/rateLimits/read') {
    if (account()?.ended) throw new Error('401 Unauthorized')
    return { rateLimits: {} }
  }
  if (method === 'config/read') return { config: { shell_environment_policy: { exclude: ['MINE'] } } }
  if (method === 'model/list') {
    return params.cursor === undefined
      ? { data: [{ id: 'gpt-big', displayName: 'GPT Big', hidden: false }, { id: 'gpt-secret', displayName: 'Secret', hidden: true }], nextCursor: '1' }
      : { data: [{ id: 'gpt-small', displayName: 'GPT Small', hidden: false }], nextCursor: null }
  }
  if (method === 'thread/start') {
    settings = params
    thread = `thread-${known().length + 1}`
    if (PRETEND_THREADS) appendFileSync(PRETEND_THREADS, `${thread}\n`)
    return { thread: { id: thread } }
  }
  if (method === 'thread/resume') {
    settings = params
    if (!known().includes(params.threadId)) throw new Error(`no rollout found for thread id ${params.threadId}`)
    thread = params.threadId
    return { thread: { id: thread } }
  }
  if (method === 'turn/start') {
    turnSettings = params
    setImmediate(() => void turn(params.input))
    return { turn: { id: 'turn-1' } }
  }
  if (method === 'turn/interrupt') {
    if (PRETEND_PID) appendFileSync(PRETEND_PID, ' interrupted')
    setImmediate(() => tell('turn/completed', { turn: { status: 'interrupted', error: null } }))
    return {}
  }
  if (method === 'account/login/start') {
    if (PRETEND_PID) writeFileSync(PRETEND_PID, String(process.pid))
    setTimeout(() => {
      // The person typed the code on the page, when the test says so.
      const wait = setInterval(() => {
        if (!existsSync(`${PRETEND_AUTH}.typed`)) return
        clearInterval(wait)
        writeFileSync(PRETEND_AUTH, JSON.stringify({ type: 'chatgpt', planType: 'plus', email: 'someone@example.com' }))
        say({ method: 'account/login/completed', params: { loginId: 'login-1', success: true, error: null } })
      }, 20)
    })
    return { type: 'chatgptDeviceCode', loginId: 'login-1', verificationUrl: PRETEND_LINK ?? 'https://auth.openai.com/codex/device', userCode: 'ABCD-EF123' }
  }
  if (method === 'account/login/cancel') return {}
  throw new Error(`unknown ${method}`)
}

if (args[0] === '--version') process.stdout.write('codex-cli 0.167.0\n')
else {
  createInterface({ input: process.stdin }).on('line', (line) => {
    const { id, method, params, result, error } = JSON.parse(line)
    if (method === undefined) return waiting.get(id)?.(error === undefined ? result : { refused: true })
    if (id === undefined) return
    try { say({ id, result: request(method, params) }) } catch (refusal) { say({ id, error: { code: -32600, message: refusal.message } }) }
  }).on('close', () => { process.exit(0) })
}
