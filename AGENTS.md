# DSH CLI Agents: guide for agents

A DeepSeek Harness (DSH) plugin, in TypeScript. `README.md` says what it does.

- The core (`src/index.ts`, `types.ts`, `adapter.ts`, `messages.ts`, `records.ts`) knows no particular agent, no Agentry, bots or sandboxes. Agents register on `ctx.brains`. `src/types.ts` is the contract.
- `src/claude-code/` is one such agent: `program.ts` starts `claude` through `ctx.subprocess`, `answer.ts` is one question, `steps.ts` reads its stream, `permission.ts` maps the chat's access mode and asks the person, `models.ts` lists its models without a message.
- `src/client/index.ts` is the web part: it turns saved steps into DSH's own `tool-call` rows. `scripts/build-client.mjs` bundles it in the form DSH's page loads (DSH's own build preset is not published).
- `cordis.patch.yml` loads the core and Claude Code. Agentry loads the core only, by its own row, and never lists this package as a bundle: with it, the operator's Claude sign-in would answer for everybody.
- The plugin was called `dsh-brains`. What saved chats and other plugins hold keeps its old name: the records `plugin:brains/*`, the provider `brain` with its model ids, the service `ctx.brains`. Never rename those; to records, only add optional fields.
- What a person reads never says "brain": say agent, or Claude Code.
- Test on DSH's real loop (`tests/brains.spec.ts`), with the pretend program `tests/claude.mjs`; then once for real in a throwaway `DSH_HOME`.
- Never add AI attribution to commits, PRs or comments. Update `CHANGELOG.md` with each change of behaviour.
