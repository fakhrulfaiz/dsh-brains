# DSH Brains

Use **Claude Code as the brain of a [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) chat**: in the web page, in the terminal and from the SDK.

A brain is who answers the chat here, not a memory. You pick it in the model menu, like any other model. It answers with its own tools, in the folder of the chat. Its steps show in the chat, and it asks you before a risky command.

![Claude Code answering in the DeepSeek Harness web page: it read and edited a file, started a helper, and now asks before it runs a command](docs/images/chat.png)

## What you get

- **The same chat.** Answers and steps are saved in the harness's own session. You can change to another model in the middle, and back: each one hears what was said before.
- **Its steps, in the harness's own look.** Read, Edit with its changes, Bash, and what its helpers do.
- **Your permission counts.** The access mode of the chat decides what it may do (see below). Questions and approvals are the harness's own cards.
- **Stop works.** Nothing of it keeps running.
- **Your own Claude Code.** It uses the `claude` program and the sign-in that are on your computer. The plugin never sees or stores your sign-in.

## Install

You need DeepSeek Harness `0.3.0-rc.4` or newer, Node 24, pnpm, and [Claude Code](https://code.claude.com/docs/en/setup), signed in (run `claude` once).

```sh
git clone https://github.com/fakhrulfaiz/dsh-brains.git
cd dsh-brains && pnpm install && cd ..
dsh plugin --profile web add ./dsh-brains
dsh --profile web
```

`pnpm install` also builds it. To take it out: `dsh plugin --profile web remove dsh-brains`.

## Use it

### Web page

Open the model menu and pick **Claude Code**. The plain name uses the model that Claude Code itself is set to; the others name one.

![The model menu with Claude Code and its models](docs/images/models.png)

### Terminal

Install it in the `headless` profile, then make it the model in `~/.dsh/profiles/headless/cordis.patch.yml`:

```yaml
- id: agent-default-model
  name: '@deepseek-ai/dsh-agent-default-model'
  config:
    provider: brain
    model: brain/claude-code
```

```sh
dsh plugin --profile headless add ./dsh-brains
dsh --profile headless --permission-mode workspace-write "Fix the failing test"
```

Nobody can answer an approval there, so what would need one is refused. `--permission-mode danger-full-access` never asks.

### SDK

Install it in the `sdk` profile, then:

```ts
import { DeepSeekHarness } from '@deepseek-ai/dsh-sdk-client'

await using harness = new DeepSeekHarness({ profile: 'sdk', provider: 'brain', model: 'brain/claude-code@sonnet' })
console.log((await harness.run('What is in this folder?')).finalResponse)
```

## What it may do

| Access mode | Claude Code |
|---|---|
| Read only | Cannot use its edit tools. Asks before a command that changes something. |
| Workspace write | Edits files in the folder. Asks before other things, such as the network. |
| Full access | Does everything without asking. |

Good to know:

- **It does not run inside the harness's sandbox.** The limits above are Claude Code's own permission rules.
- What you allowed in your own Claude Code settings is allowed here too, without a question. Its hooks, skills and MCP servers work as in a terminal, also those of the folder, so use it in folders you trust.
- Reading the web never asks.

## Settings

All optional, in the `cordis.patch.yml` of your profile:

```yaml
- id: brains-claude-code
  name: 'dsh-brains/claude-code'
  config:
    command: claude            # the program, if it is not on the PATH
    model: sonnet              # when the chat names no model
    env:                       # more environment for the program
      ANTHROPIC_API_KEY: !!js process.env.ANTHROPIC_API_KEY
```

The harness keeps the keys of its own environment from other programs, so a key must be named here.

Use your own Claude plan for yourself only. If other people use your harness, use an API key.

## How it works

```mermaid
flowchart LR
  You([You]) --> H[DeepSeek Harness<br/>web · terminal · SDK]
  H -- "model: brain/claude-code" --> B[DSH Brains]
  B -- starts --> C[claude<br/>your sign-in, your folder]
  C -- steps and answer --> B
  B -- saved in the chat --> H
  C -. may I? .-> B -. approval .-> H
```

The package has three parts:

| Part | What it does |
|---|---|
| `dsh-brains` | The core: a model provider named `brain`. It knows no agent by itself. |
| `dsh-brains/claude-code` | Claude Code, with the program on this computer. |
| `dsh-brains/client` | The web part: draws saved steps with the harness's own rows. |

A brain is not a subagent. A subagent does one job for whoever answers; a brain is the one who answers.

Claude Code keeps a private session per chat, and the plugin goes on in it. When another model answered in between, it is told what was said. When the private session is gone, or the chat is a fork, it gets the conversation so far, up to 20,000 characters. It is never asked twice for one message, because it may already have changed files.

## Add another agent

Write a harness plugin that registers it:

```ts
export const inject = ['brains']

export function apply(ctx) {
  ctx.brains.register({
    id: 'my-agent',
    name: 'My agent',
    async answer({ text, earlier, resume, model, signal }, out) {
      // Start the agent, or go on in its private session `resume`.
      out.session('its own session id')
      out.step({ kind: 'call', id: '1', call: 'c1', name: 'Bash', input: '{"command":"ls"}', at: Date.now() })
      out.step({ kind: 'result', id: '2', call: 'c1', output: 'a.txt', at: Date.now() })
      return { ok: true, answer: 'There is one file.' }
    },
  })
}
```

It is then in the model menu, and its steps show in the web page. The contract is [`src/types.ts`](src/types.ts).

A host that starts Claude Code its own way, as [Agentry](https://github.com/fakhrulfaiz/agentry-web) does with sandboxes, registers its own `claude-code`; the one here then steps aside.

## Not there yet

- The answer comes as a whole, not word by word. The steps are live.
- Pictures and files you attach do not reach the agent.
- The harness's own tools, skills and MCP servers are not given to it.
- Tried on Linux only.

## Develop

`pnpm install`, `pnpm test`, `pnpm typecheck`, `pnpm build`. The tests run on the harness's real loop, with a pretend `claude`, so they need no sign-in.

MIT licence. Not made by or connected to DeepSeek or Anthropic.
