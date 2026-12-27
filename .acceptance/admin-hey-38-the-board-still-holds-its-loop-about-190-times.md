The board's 30-second check of its Tailscale serves runs in a child of Node, so its `systemctl` and `tailscale` calls no longer hold the board's loop (HEY-38). The blocking ledger treats `src/install/service/command-runs.ts` as a seam, and a board told to stop while the check is out ends that pass's look after the host.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool/serve-check-child/serve-check-child.e2e.test.ts src/ticket-mode/pool/serve-check-child/serve-check-child.test.ts src/ticket-mode/pool/pool-exposure.test.ts src/ticket-mode/instance-health/blocking-ledger.test.ts src/ticket-mode/after-merge/host-doctor.test.ts
```

Consumer-declaration: none -- no host file key or contract changes.
