# HEY-153: `prompt:session` runs as a process on a ticket-only host

The defect (an import-time read of the project declaration in `handoff-queue.ts`) was already fixed on main by `9ccf79c1d` (HEY-104). This change adds the missing process-level guard: `src/prompt-session.ts` run with `node` on a ticket-only host does not refuse, asks herdr in the host's session, and with `--decision` delivers to the liaison without clearing it.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/seat-prompt/prompt-session-ticket-host.test.ts src/messaging/ticket-host-delivery.test.ts
```
