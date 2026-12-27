`work:gate` refuses by name on a ticket-only host before it starts or writes anything. Its GitHub status child is ended when the gate exits, and writes to a file the gate opened, never to a path (HEY-488).

Acceptance:

```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/install/host/ticket-only-host-readers.e2e.test.ts src/packaging/work-gate-reads/work-gate-github-incident.e2e.test.ts src/packaging/work-gate-reads/work-gate-github-incident.test.ts src/reviewer/reviewer-auth-gate.test.ts src/host/disk-headroom.e2e.test.ts
```
