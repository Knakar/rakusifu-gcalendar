# Project guidelines

This Google Apps Script project reads confirmed shifts from Rakushifu and will write them to Google Calendar. These rules apply to whichever agent runs the main session (Claude Code, Codex, agy, or another CLI).

## Commands

| Purpose | Command |
|---|---|
| Tests | `npm test` (one file: `npm test -- tests/<file>.test.ts`) |
| Type check | `npm run typecheck` |
| Build to `dist/main.js` | `npm run build` |
| Everything CI runs | `npm run check` |
| Start one role | `npm run agent -- <role> <task-id>` |
| Polish Japanese documents | `npm run agent -- polish <file.md>...` |

## Map

- `src/index.ts`: entry point (`main`) and shared types. `src/rakushifu.ts`: Rakushifu sign-in and schedule parsing. `src/googleCalnedar.ts`: calendar side, still empty.
- `tests/`: Vitest tests for `src/`.
- `docs/tasks/<task-id>/`: `task.md` (request and acceptance criteria) and `design.md`.
- `harness/`: the workflow, packaged as a plugin. `run.mjs` starts the roles, `config.json` sets each role's files and models, `roles/` holds the briefs, `skills/` the procedures, and `vendor/yomiyasu` an unmodified copy of yomiyasu 3.5.1 (MIT; do not edit it). Overview in Japanese: [docs/harness.md](docs/harness.md).

## Workflow

- A change to product behavior follows [harness/skills/dev-task/SKILL.md](harness/skills/dev-task/SKILL.md): design -> test (red) -> implement (green) -> docs -> polish -> review. Read that file if your CLI does not load skills.
- Design, tests, and implementation go to separate roles through the runner. The main agent does not write them itself, and does not work around the file limits by pasting extra context into `--note`.
- Small changes skip the roles: typos, comments, configuration, dependencies, and the harness. The main agent makes them directly. A small bug fix may also be done directly, but write the failing test first.
- Japanese documents tracked by Git are polished with yomiyasu on Neon before they are committed ([polish-docs](harness/skills/polish-docs/SKILL.md)).

## Code

- Keep fetching, parsing, and calendar writing in separate modules.
- Keep it simple: no single-use helpers, no speculative options, and no try/catch except at a real boundary.
- Tests fake `UrlFetchApp` and the other Apps Script globals. They never call Rakushifu or Google.

## Boundaries

- Never read, print, or commit `dist/settings.html` (real credentials), `.clasp.json`, or `.env*`.
- Never run `clasp push`, call the real services, or change a real calendar unless the user asks for that run.
- Ask the user when a decision depends on what they want, for example how to treat edited or deleted calendar events.

## Local setup only

- Keep every setting, skill, and plugin inside this repository. Do not change global configuration such as `~/.claude`, `~/.codex`, or `~/.gemini`, and do not install plugins or packages globally.

## Git

- Work on a feature branch (`feat/`, `fix/`, `docs/`, `chore/`), not on `master`. Roles never use git; the main agent does all of the following itself.
- Commit atomically: one logical change per commit, with its tests, in a state where `npm run check` passes. Keep refactoring, formatting, dependency updates, and unrelated documents in their own commits. Use Conventional Commits.
- Stage explicit paths only, never `git add .` or `git add -A`, and compare `git diff --cached --stat` with the intended files before committing.
- Committing, pushing feature branches, and opening pull requests are always allowed without asking.
- Merging is allowed without asking when CI (`.github/workflows/ci.yml`) ran on the pull request and every job passed (`gh pr checks <number> --watch`). Use `gh pr merge <number> --merge`. Never merge when CI is missing, pending, or failing, and never use `--admin`.
- Never push directly to `master`, force-push, or rewrite pushed history.
