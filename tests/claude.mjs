// A pretend `claude`: says what it was started with, and does what its message says.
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
async function run(task) {
  if (session === 'gone') { process.stderr.write('No conversation found with session ID: gone'); process.exit(1) }
  say({ type: 'system', subtype: 'init', session_id: session })
  let result = 'Done.'
  if (task === 'steps') {
    use('c1', 'Bash', { command: 'ls' }); got('c1', 'a.txt')
    use('c2', 'Task', { description: 'look' }); use('c3', 'Read', { file_path: 'a.txt' }, 'c2'); got('c3', 'x', 'c2'); got('c2', [{ type: 'text', text: 'It is x.' }])
  } else if (task === 'curl') {
    use('c1', 'Bash', { command: 'curl example.com' })
    const answer = await may('Bash', { command: 'curl example.com' })
    got('c1', answer.behavior === 'allow' ? 'ok' : answer.message, null, answer.behavior !== 'allow'); result = answer.behavior
  } else if (task === 'question') result = JSON.stringify((await may('AskUserQuestion', { questions: [{ question: 'Which?', header: 'Colour', options: [{ label: 'Red' }, { label: 'Blue' }] }] })).updatedInput.answers)
  else if (task === 'hang') { use('c1', 'Bash', { command: 'sleep 99' }); setInterval(() => {}, 1000); return }
  else if (task === 'login') { say({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login' }); return }
  else if (task === 'args') result = JSON.stringify({ args, nested: process.env.CLAUDECODE ?? null, key: process.env.ANTHROPIC_API_KEY ?? null, cwd: process.cwd() })
  say({ type: 'result', subtype: 'success', is_error: false, result, modelUsage: { x: { inputTokens: 2, cacheCreationInputTokens: 3, cacheReadInputTokens: 4, outputTokens: 5 } } })
}
createInterface({ input: process.stdin }).on('line', (line) => {
  const frame = JSON.parse(line)
  if (frame.type === 'user') void run(frame.message.content)
  else if (frame.type === 'control_response') waiting.get(frame.response.request_id)?.(frame.response.response)
  else if (frame.request?.subtype === 'initialize') say({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id, response: { models: [{ value: 'default', displayName: 'Default' }, { value: 'sonnet', displayName: 'Sonnet', description: 'Sonnet 5.6 · Fast' }] } } })
}).on('close', () => { if (session !== undefined || args.includes('--no-session-persistence')) process.exit(0) })
