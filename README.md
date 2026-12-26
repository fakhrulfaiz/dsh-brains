# Agentry Brains

A plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH) that lets a whole agent, such as Claude Code, answer a chat as its **brain**.

The agent's answers and steps are saved in the chat's own DSH session. So you can change the brain in the middle of a chat: the next one hears what was said before.

A brain is not a subagent. A subagent does one job for whoever answers; a brain is the one who answers.

## How it works

The plugin adds one model provider, `brain`. Each agent is a model of it: `brain/claude-code`, or `brain/claude-code@sonnet`. It knows no agent by itself. Another plugin says how to start one:

```ts
ctx.brains.register({
  id: 'claude-code',
  name: 'Claude Code',
  async answer({ text, earlier, resume, model, signal }, out) {
    // Start the agent, or go on in its private session `resume`.
    out.session('its own session id')
    out.step({ kind: 'call', id: '1', call: 'c1', name: 'Bash', input: '{"command":"ls"}', at: Date.now() })
    return { ok: true, answer: 'Done.' }
  },
})
```

| What happens | What the agent gets |
|---|---|
| A new message | The message, and its own session to go on with |
| Another brain answered in between | The same, and what was said meanwhile (`earlier`) |
| It is new in this chat, its session is gone, or the chat is a fork | The message, and the conversation so far, up to 20,000 characters |

- It is never asked twice for one message, because it may already have changed files. The one exception is a private session that is gone (`lost`).
- Stop waits until `answer` ends, so nothing of the agent still runs.
- Steps are saved as DSH plugin records (`plugin:brains/step`). A DSH without this plugin opens the chat and skips them.

## Develop

Node 24 and pnpm: `pnpm install`, `pnpm test`, `pnpm typecheck`, `pnpm build`. The tests run on DSH's real loop. Made for DSH `0.3.0-rc.4`.

MIT licence.
