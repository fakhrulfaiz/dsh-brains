// A pretend `claude`: says what it was started with, and does what its message says.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const args = process.argv.slice(2), option = name => args[args.indexOf(name) + 1]
const say = frame => { process.stdout.write(`${JSON.stringify(frame)}\n`) }
const waiting = new Map()
const session = args.includes('--resume') ? option('--resume') : option('--session-id')
const use = (id, name, input, parent = null) => { say({ type: 'assistant', parent_tool_use_id: parent, message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name, input }] } }) }
const got = (id, content, parent = null, is_error = false) => { say({ type: 'user', parent_tool_use_id: parent, message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error }] } }) }
const may = (tool_name, input) => new Promise((resolve) => {
  waiting.set('ask', resolve)
  say({ type: 'control_request', request_id: 'ask', request: { subtype: 'can_use_tool', tool_name, tool_use_id: 'c1', input } })
})
/** A piece of what is being written, as `--include-partial-messages` gives it. */
const piece = (text, parent = null) => { say({ type: 'stream_event', parent_tool_use_id: parent, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } }) }
const pause = () => new Promise(resolve => setTimeout(resolve, 80))
async function write(id, ...pieces) {
  for (const text of pieces) { piece(text); await pause() }
  say({ type: 'assistant', parent_tool_use_id: null, message: { id, content: [{ type: 'text', text: pieces.join('') }] } })
}
async function run(task) {
  if (session === 'gone') { process.stderr.write('No conversation found with session ID: gone'); process.exit(1) }
  say({ type: 'system', subtype: 'init', session_id: session })
  let result = 'Done.'
  if (task === 'writes') {
    say({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'secret' } } })
    await write('m1', 'I look ', 'first.')
    piece('a helper writes', 'c1')
    use('c1', 'Bash', { command: 'ls' }); got('c1', 'a.txt')
    await write('m2', 'One ', 'file.')
    result = 'One file.'
  } else if (task === 'steps') {
    use('c1', 'Bash', { command: 'ls' }); got('c1', 'a.txt')
    use('c2', 'Task', { description: 'look' }); use('c3', 'Read', { file_path: 'a.txt' }, 'c2'); got('c3', 'x', 'c2'); got('c2', [{ type: 'text', text: 'It is x.' }])
  } else if (task === 'curl') {
    use('c1', 'Bash', { command: 'curl example.com' })
    const answer = await may('Bash', { command: 'curl example.com' })
    got('c1', answer.behavior === 'allow' ? 'ok' : answer.message, null, answer.behavior !== 'allow'); result = answer.behavior
  } else if (task === 'question') result = JSON.stringify((await may('AskUserQuestion', { questions: [{ question: 'Which?', header: 'Colour', options: [{ label: 'Red' }, { label: 'Blue' }] }] })).updatedInput.answers)
  else if (task === 'hang') { use('c1', 'Bash', { command: 'sleep 99' }); setInterval(() => {}, 1000); return }
  else if (task === 'login') { say({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login' }); return }
  else if (task.startsWith('wait ')) {
    while (!existsSync(task.slice(5))) await new Promise(resolve => setTimeout(resolve, 20))
    result = JSON.stringify(args)
  } else if (task === 'args') result = JSON.stringify({ args, nested: process.env.CLAUDECODE ?? null, key: process.env.ANTHROPIC_API_KEY ?? null, cwd: process.cwd() })
  say({ type: 'result', subtype: 'success', is_error: false, result, modelUsage: { x: { inputTokens: 2, cacheCreationInputTokens: 3, cacheReadInputTokens: 4, outputTokens: 5 } } })
}
/** Whether somebody is signed in is kept in the file `PRETEND_AUTH`. */
const AUTH = process.env.PRETEND_AUTH ?? ''
if (args[0] === '--version') process.stdout.write('2.0.0 (Claude Code)\n')
else if (args[0] === 'auth' && args[1] === 'status') {
  const status = existsSync(AUTH) ? JSON.parse(readFileSync(AUTH, 'utf8')) : process.env.ANTHROPIC_API_KEY ? { loggedIn: true, authMethod: 'api_key' } : { loggedIn: false, authMethod: 'none' }
  process.stdout.write(`${JSON.stringify({ ...status, ...(process.env.ANTHROPIC_API_KEY ? { apiKeySource: 'ANTHROPIC_API_KEY' } : {}) }, null, 2)}\n`)
  process.exitCode = status.loggedIn ? 0 : 1
} else if (args[0] === 'auth' && args[1] === 'login') {
  if (process.env.PRETEND_PID) writeFileSync(process.env.PRETEND_PID, `${process.pid} ${process.env.BROWSER}`)
  const link = process.env.PRETEND_LINK ?? 'https://claude.ai/oauth/authorize?code=true'
  process.stdout.write(`Opening browser to sign in\nIf the browser didn't open, visit:\n\u001b]8;;${link}\u0007${link}\u001b]8;;\u0007\nPaste code here if prompted > `)
  if (process.env.PRETEND_LINK) process.exit(1)
  createInterface({ input: process.stdin }).on('line', (line) => {
    if (!line.includes('#')) return process.stdout.write("That doesn't look like the full code. Copy all of it, including the # in the middle.\n")
    if (line !== 'good#code') { process.stderr.write("Couldn't log in: That code wasn't accepted.\n"); process.exit(1) }
    writeFileSync(AUTH, JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'pro', email: 'someone@example.com' }))
    process.exit(0)
  })
  setInterval(() => {}, 1000)
} else {
  createInterface({ input: process.stdin }).on('line', (line) => {
    const frame = JSON.parse(line)
    const content = frame.type === 'user' ? frame.message.content : undefined
    if (typeof content === 'string') void run(content)
    // With pictures: says what it got.
    else if (content !== undefined) say({ type: 'result', subtype: 'success', is_error: false, result: JSON.stringify(content) })
    else if (frame.type === 'control_response') waiting.get(frame.response.request_id)?.(frame.response.response)
    else if (frame.request?.subtype === 'initialize') say({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id, response: { models: [{ value: 'default', displayName: 'Default' }, { value: 'sonnet', displayName: 'Sonnet', description: 'Sonnet 5.6 · Fast' }] } } })
  }).on('close', () => { if (session !== undefined || args.includes('--no-session-persistence')) process.exit(0) })
}
