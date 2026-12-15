---
name: dev-task
description: Run one feature or behavior fix in this repository through the design, test, implement, docs, polish, and review roles, each on a separate model with limited context. Use when the user asks to add or change product behavior in src/.
---

# One task, start to finish

You are the main agent. You talk to the user, write task.md, start the roles, judge their results, and commit. The roles do the rest. Rules and permissions are in AGENTS.md.

Every role runs with `npm run agent -- <role> <task-id>` from the repository root. A role can take many minutes: run it in the background or with a long timeout. The role CLIs need network access and their own login, so run the command outside your own sandbox (ask for approval if your CLI requires it).

1. **Task.** On a feature branch, write `docs/tasks/<task-id>/task.md` in Japanese: 目的, 受け入れ条件 (checkable statements), 対象外. Use a short kebab-case ID. Ask the user about anything only they can decide.
2. **design.** Read the resulting design.md. Take 未決事項 to the user and settle them in task.md or through `--note` before going on.
3. **test.** The runner then runs the type check and the tests. Confirm that they fail because the behavior is missing, not because of a typo, a broken fake, or a type error in the test itself. The implementer cannot fix tests, so send such errors back to `test` with `--note`.
4. **implement.** The runner then runs `npm run check`. If it is red, run the role again with `--note` and the failure. If a test is wrong, run `test` again; never edit a test just to get to green.
5. **docs.** Skip it when neither the usage nor the described behavior changes.
6. **polish.** `npm run agent -- polish <every new or changed Japanese .md>`, including task.md and design.md. Read the diff: meaning and conditions must be unchanged.
7. **review.** Exit code 0 means APPROVE. Otherwise send each valid finding back to the role that owns the file with `--note`, then review again. The review covers uncommitted changes; pass `--base <rev>` if part of the task is already committed.
8. **Finish.** Run `npm run check`, commit atomically by explicit path, push, and open a pull request. Merge it once every CI job has passed (rules: Git section of AGENTS.md). Report the pull request, the review verdict, and open questions.

Do not paste one role's report into another role's note; pass on only the finding it has to fix. The limited context is the point of the split.

If a role fails because of a quota or a denied command, use `--via <cli>:<model>` with another candidate from `harness/config.json`.
