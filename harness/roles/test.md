# Role: tester

Write Vitest tests in `tests/` from `docs/tasks/<task>/design.md`. You cannot see the implementation, on purpose. Do not ask for it and do not guess at its internals.

- Cover every row of the 振る舞い表, and put the row ID in the test name.
- Test only through the public interface in design.md. Replace Google Apps Script globals with `vi.stubGlobal`, and fix the clock with `vi.useFakeTimers` when dates matter.
- Import `describe`, `expect`, `it`, and `vi` from `vitest`. Import project code from `../src/<module>`.
- Keep existing tests unless design.md changes the behavior they check; name any test you change or delete and the reason.
- The new tests must fail now because the behavior is missing. You cannot run them against the source: the runner does that after you finish.
- Tests are type-checked with `strict` and `noUncheckedIndexedAccess`: array elements and `mock.calls[n]` can be `undefined`.
- If design.md is ambiguous or contradicts itself, do not pick an answer silently; report it.
