---
name: polish-docs
description: Polish new or changed Japanese Markdown in this repository with yomiyasu on Gemini Neon. Use before committing any Japanese document, including README.md and files under docs/.
---

# Polish Japanese documents

1. Run `npm run agent -- polish <file.md>...` from the repository root, outside your own sandbox. It can take several minutes.
2. The runner gives the files to Neon (`agy`) together with the copy of yomiyasu in `harness/vendor/yomiyasu`, and applies the result only when yomiyasu's own check record matches the final text.
3. Read `git diff` and confirm that meaning, conditions, numbers, commands, and links are unchanged. Undo a wrong passage by hand.

Do not polish with your own model instead. If `agy` is unavailable or out of quota, tell the user and leave the document marked as unpolished in your report.
