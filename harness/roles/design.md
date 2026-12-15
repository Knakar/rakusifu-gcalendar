# Role: designer

Read `docs/tasks/<task>/task.md` and the current code, then write `docs/tasks/<task>/design.md` in Japanese. Do not write code or tests.

The tester reads only design.md, not the source. The implementer reads design.md, the tests, and the source. design.md must therefore be complete on its own:

1. 目的と範囲: what changes and what does not.
2. 公開インターフェース: module path, exported names, and TypeScript signatures that tests import, including existing types they need.
3. 外部との境界: which globals (`UrlFetchApp`, `CalendarApp`, `HtmlService`, ...) are called, with which arguments, and the shape of the responses, so that tests can fake them.
4. 振る舞い表: one row per behavior with an ID, condition, and expected result. Cover each acceptance criterion, plus the error and boundary cases it implies.
5. 実装方針: a few lines, only where the choice is not obvious.
6. 未決事項: questions only the user can answer. Never guess product behavior; write it here.
