# Changelog

## Unreleased

- 2026-12-28: Codex answers chats too: pick **Codex** in the model menu. It has its own card under Settings > CLI agents, with sign-in by a link and a code, its own API key (`CLI_AGENTS_CODEX_API_KEY`), models, steps, approvals and Stop. New row `cli-agents-codex`. It needs the `codex` program (`npm install -g @openai/codex`).
- 2026-12-28: In the web page the answer of Claude Code appears while it writes. The saved chat is as before. After Stop, what was being written is now kept.
- 2026-12-28: Claude Code sees the pictures you attach. An agent that does not say `takesImages` is now treated as a model without pictures, so the harness refuses them instead of dropping them.
- 2026-12-28: A settings page, **Settings > CLI agents**: see whether Claude Code is installed and signed in, sign in, switch it off, pick a model, name the program, keep an API key. New row `cli-agents-web`, new `enabled` setting. Changes count without a restart. The plugin now needs DeepSeek Harness 0.4.0-rc.1 or newer.
- 2026-12-28: The plugin is now called `dsh-cli-agents` (before: `dsh-brains`), and its rows are `cli-agents` and `cli-agents-claude-code`. Take the old one out and add the new one. Saved chats and the model id `brain/claude-code` stay as they are.
- 2026-12-28: Built and tested on DeepSeek Harness 0.4.0-rc.1.

- 2026-12-27: The package is now called `dsh-brains` (before: `@agentry/brains`). Change the name in your profile's `cordis.patch.yml`; saved chats stay as they are.
- 2026-12-27: Works in any DeepSeek Harness, without Agentry. Claude Code is included, with the program and the sign-in of the computer: in the web page (model menu, steps, approvals, questions), in the terminal and from the SDK.
- 2026-12-27: The access mode of the chat decides what Claude Code may do.
- 2026-12-27: `register(brain, { isDefault: true })`: a brain that steps aside for the one a host brings.
- 2026-12-27: Fixed: with DSH's own title plugin, chats were named after its instruction. The title is now the first words of the person.
- 2026-12-26: First version: an agent answers a DSH chat as its brain. Steps and answers are saved in the chat, the brain can change midway, Stop, and a lost private session.
