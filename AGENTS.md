# AgentPeek

A standalone macOS app (Electron, TypeScript, React) that shows what the user's local Codex, Claude Code and Antigravity sessions are doing while its window is open. Setup, commands and layout: [`README.md`](README.md) and [`DEVELOPMENT.md`](DEVELOPMENT.md).

`npm run typecheck`, `npm run lint` and `npm test` enforce the process boundary, renderer security settings, IPC validation, the file allowlist and the no-network rule. The rules below are the ones they cannot check.

## Rules

- Treat the tools' files and settings as read-only, including your own commands: never write, rename, lock or delete anything under `~/.codex`, `~/.claude` or `~/.gemini`, and never open credential files such as `auth.json` or `*.key`.
- Conversation text appears only on screen. Never put real conversation text in code, fixtures, tests, logs or evidence; use synthetic data.
- Remote View (opt-in, loopback only, reached through the user's own Tailscale login) is the only network feature. Do not widen what it sends without the user's approval.
- Ask before relaxing the renderer sandbox, context isolation, the preload API or IPC validation, even if a test has to change.
- AgentPeek is standalone and runs only while the user has it open: no code, storage or integration shared with other projects, and no background process or telemetry.
- Ask before launching anything that opens a window. Agent-run launches use synthetic fixture data unless the user agrees to real data for that run. Quit every process you start.
- Commit or push only when the user asks. Write code, docs and commit messages in English.

## Verification

After a change a user can observe (window content, menus, shortcuts, window and app lifecycle, what the page may do), verify it in the running app with [`verify-agentpeek`](.agents/skills/verify-agentpeek/SKILL.md) and report the evidence. If verification cannot run, report the change as unverified and say why. A new or changed feature updates its recipe in `.agents/skills/verify-agentpeek/features/` in the same change.

## Local documents

`docs/` and `plan/` are local and ignored by Git; other checkouts may not have them. Update a document when your change makes it wrong.

- `docs/REQUIREMENTS.md`: product behavior, scope, privacy rules and approved decisions.
- `docs/ARCHITECTURE.md`: process boundaries, IPC, sources, state, security and fixture mode.
- `plan/<feature>/`: plans, decision records and acceptance evidence. Read `plan/remote-view/design/scope-privacy-decision.md` and `recent-messages-decision.md` before changing what Remote View sends.
