# HEY-717: a verifier run reads another host's run scope CPU figures

Each board writes its run scopes' CPU figures to its journal every 5 minutes. A board whose monitoring store holds a host's figures lines counts `<host>-cgroup-files` as had, and the verifier's brief says how to read the lines.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/scope-figures/write.test.ts src/ticket-mode/scope-figures/write-pass.test.ts src/ticket-mode/pool/checks/pool-check-journal.test.ts src/ticket-mode/after-merge/verify/verifier-brief.test.ts src/ticket-mode/server/budget-waits-wiring.test.ts
```
