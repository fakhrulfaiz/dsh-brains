# DSH CLI Agents

Let **Claude Code or Codex answer a [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) chat**: in the web page, in the terminal and from the SDK.

You pick it in the model menu, like any other model. It is not a subagent that does one job for another model: it is the one you talk to. It answers with its own tools, in the folder of the chat. Its steps show in the chat, and it asks you before a risky command.

![Claude Code answering in the DeepSeek Harness web page: it read and edited a file, started a helper, and now asks before it runs a command](docs/images/chat.png)

## What you get

- **The same chat.** Answers and steps are saved in the harness's own session. You can change to another model in the middle, and back: each one hears what was said before.
- **Its steps, in the harness's own look.** Read, Edit with its changes, Bash, and what its helpers do.
- **Its words while it writes**, in the web page.
- **Pictures you attach.** It sees them. It opens other attached files by itself, and asks you first when they are outside the folder.
- **Your permission counts.** The access mode of the chat decides what it may do (see below). Questions and approvals are the harness's own cards.
- **Stop works.** Nothing of it keeps running.
- **Your own Claude Code and Codex.** They use the `claude` and `codex` programs and the sign-ins that are on your computer. The plugin never reads or stores your sign-in.

## Install

You need DeepSeek Harness `0.4.0-rc.1` or newer, Node 24, pnpm, and at least one of:

- [Claude Code](https://code.claude.com/docs/en/setup), signed in (in the web page, or run `claude` once).
- [Codex](https://github.com/openai/codex) (`npm install -g @openai/codex`), signed in (in the web page, or run `codex login`). Tried with 0.167.

```sh
git clone https://github.com/fakhrulfaiz/dsh-cli-agents.git
cd dsh-cli-agents && pnpm install && cd ..
dsh plugin --profile web add ./dsh-cli-agents
dsh --profile web
```

`pnpm install` also builds it. To take it out: `dsh plugin --profile web remove dsh-cli-agents`.

## Set it up

Open **Settings > CLI agents** in the web page. It shows whether each program is installed and signed in, and you can sign in there.

![Settings, CLI agents: Claude Code is signed in with a Pro plan and Codex with a Plus plan](docs/images/settings.png)

## Use it

### Web page

Open the model menu and pick **Claude Code** or **Codex**. The plain name uses the model that the program itself is set to; the others name one.

![The model menu with Claude Code, Codex and their models](docs/images/models.png)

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
dsh plugin --profile headless add ./dsh-cli-agents
dsh --profile headless --permission-mode workspace-write "Fix the failing test"
```

For Codex write `model: brain/codex`.

Nobody can answer an approval there, so what would need one is refused. `--permission-mode danger-full-access` never asks.

### SDK

Install it in the `sdk` profile, then:

```ts
import { DeepSeekHarness } from '@deepseek-ai/dsh-sdk-client'

await using harness = new DeepSeekHarness({ profile: 'sdk', provider: 'brain', model: 'brain/claude-code@sonnet' })
console.log((await harness.run('What is in this folder?')).finalResponse)
```

## What it may do

| Access mode | Claude Code | Codex |
|---|---|---|
| Read only | Cannot use its edit tools. Asks before a command that changes something. | Changes no files. Its commands run in its read-only sandbox, and it asks before one leaves it. |
| Workspace write | Edits files in the folder. Asks before other things, such as the network. | Its commands and edits stay in the folder (and `/tmp`), without network. It asks before it goes outside. |
| Full access | Does everything without asking. | No sandbox, and it never asks. |

Good to know:

- **Neither runs inside the harness's sandbox.** The limits above are Claude Code's own permission rules and Codex's own sandbox.
- What you allowed in your own Claude Code settings or Codex rules is allowed here too, without a question. Their MCP servers, and Claude Code's hooks and skills, work as in a terminal, also those of the folder, so use them in folders you trust.
- The chat's access mode wins over the sandbox and approval settings in your Codex `config.toml`.
- Reading the web never asks.

## Settings

**Settings > CLI agents**, one card for each:

- **On or off.** Off takes it out of the model menu.
- **Sign in.**
  - Claude Code runs `claude auth login`: you open the page it gives and paste the code back.
  - Codex gives a link and a code: you type the code on that page. Your ChatGPT account may need device sign-in switched on in its security settings.
  - There is no sign-out, because that would sign the whole computer out (`claude auth logout`, `codex logout`).
- **Model**, used when the chat names no model.
- **More:** the program, if it is not the one on the PATH, and an API key. The key is kept in the harness's credentials and is never shown again.
  - Claude Code: `CLI_AGENTS_CLAUDE_API_KEY`. It is not `ANTHROPIC_API_KEY`, so the key of the harness's own models never moves Claude Code off your plan.
  - Codex: `CLI_AGENTS_CODEX_API_KEY`. It is not `OPENAI_API_KEY`. It does not replace your `codex login`: your `auth.json` stays as it is, and the commands Codex runs do not get the key.

A change counts from the next answer, without a restart.

The same can be written in the `cordis.patch.yml` of your profile, all optional:

```yaml
- id: cli-agents-claude-code
  name: 'dsh-cli-agents/claude-code'
  config:
    enabled: true              # false: not in the model menu
    command: claude            # the program, if it is not on the PATH
    model: sonnet              # when the chat names no model
    env:                       # more environment for the program
      ANTHROPIC_API_KEY: !!js process.env.ANTHROPIC_API_KEY
- id: cli-agents-codex
  name: 'dsh-cli-agents/codex'
  config:
    env:
      CLI_AGENTS_CODEX_API_KEY: !!js process.env.OPENAI_API_KEY
```

The harness keeps the keys of its own environment from other programs, so a key must be named here.

Use your own Claude or ChatGPT plan for yourself only. If other people use your harness, use an API key.

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/how-it-works-dark.png">
  <img alt="You talk to DeepSeek Harness. It asks DSH CLI Agents, which starts claude or codex with your sign-in in your folder. Steps and the answer come back and are saved in the chat, and questions become approvals." src="docs/images/how-it-works.png">
</picture>

The package has five parts:

| Part | What it does |
|---|---|
| `dsh-cli-agents` | The core: a model provider named `brain` (the plugin's first name). It knows no agent by itself. |
| `dsh-cli-agents/claude-code` | Claude Code, with the program on this computer. |
| `dsh-cli-agents/codex` | Codex, with the program on this computer (`codex app-server`). |
| `dsh-cli-agents/web` | The server side of the settings page. |
| `dsh-cli-agents/client` | The web part: draws saved steps with the harness's own rows, and the settings page. |

Each agent keeps a private session per chat, and the plugin goes on in it. When another model answered in between, it is told what was said. When the private session is gone, or the chat is a fork, it gets the conversation so far, up to 20,000 characters. It is never asked twice for one message, because it may already have changed files.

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

It is then in the model menu, and its steps show in the web page. To give it a card under Settings > CLI agents, also add its setup with `ctx.cliAgents.register(...)` (`AgentSetup` in the same file). To show its words while it writes, call `out.words?.(piece)`. To get the pictures of a message in `question.images`, set `takesImages: true`. The contract is [`src/types.ts`](src/types.ts).

A host that starts Claude Code or Codex its own way, as [Agentry](https://github.com/fakhrulfaiz/agentry-web) does with sandboxes, registers its own `claude-code` or `codex`; the one here then steps aside.

## Not there yet

- In the terminal and the SDK the answer comes as a whole.
- The harness's own tools, skills and MCP servers are not given to it.
- Tried on Linux only.

## Develop

`pnpm install`, `pnpm test`, `pnpm typecheck`, `pnpm build`. The tests run on the harness's real loop, with a pretend `claude` and `codex`, so they need no sign-in.

MIT licence. Not made by or connected to DeepSeek, Anthropic or OpenAI.
