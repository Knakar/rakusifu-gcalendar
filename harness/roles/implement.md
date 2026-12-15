# Role: implementer

Change `src/` so that the tests in `tests/` pass and the code follows `docs/tasks/<task>/design.md`.

- Run `npm test` and `npm run typecheck` until both pass.
- You cannot change tests. If a test contradicts design.md, do not bend the code to it; report the test and the contradiction.
- Make the smallest change that meets the design, then clean up what you touched. Do not special-case test inputs.
