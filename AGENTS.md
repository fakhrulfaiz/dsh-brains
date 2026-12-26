# Agentry Brains: guide for agents

A DSH plugin, in TypeScript. `README.md` says what it does; the design is `docs/superpowers/specs/2026-12-26-brain-plugin-design.md` in `agentry-web`.

- Nothing here knows a particular agent, Agentry, bots or sandboxes. They register on `ctx.brains`.
- `src/types.ts` is the contract, `src/adapter.ts` one answer, `src/messages.ts` what the agent gets, `src/records.ts` what is saved.
- Record names and shapes are stored in people's chats: add optional fields, never rename.
- Test on DSH's real loop (`tests/brains.spec.ts`), not with a stand-in for it.
- Never add AI attribution to commits, PRs or comments. Update `CHANGELOG.md` with each change of behaviour.
