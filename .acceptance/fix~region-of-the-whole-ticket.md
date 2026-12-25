The reviewer's instructions say that a planned ticket's Region is every path any of its steps names, which is what `ticket:paperwork` already reads. A path that no step names still needs its `Outside-Region:` line.

Acceptance:
```bash
set -euo pipefail
grep -q "the Region is that of the whole ticket" src/skills/row-review/SKILL.md
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/paperwork
```
