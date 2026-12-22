Every run is started with the board's live host file in its Claude settings, a run whose host file cannot be read is not started, and an update re-points units left naming a gone path of `~/.agent-org`.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/pool-start-host-file.test.ts src/ticket-mode/server-host-file.test.ts src/install/unit-home-references.test.ts src/ticket-mode/live-host-rule.test.ts src/ticket-mode/pr-open-ticket-only-host.test.ts
```
