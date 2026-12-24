The error panels, the alerts and `atomaut errors` stop counting lines that need nobody (HEY-364, step 1 of 2). A line may state its own level; lines of a run's scope are not errors; and both stores keep an idle connection longer than Vector does.

The two tests against a real Vector and real stores (`vector.host.test.ts`, `idle-connections.host.test.ts`) need a host with Vector 0.64.0 and Docker, so they are not in the block. `update-units.test.ts` needs a token the acceptance job does not have, so CI's tests run it.

Acceptance:
```bash
npx tsc --noEmit -p tsconfig.json
npx rstest run --config scripts/rstest/rstest.config.ts src/monitoring/own-journal src/monitoring/install.test.ts src/lib/level-line.test.ts src/ticket-mode/change-hints/listen-source.test.ts src/ticket-mode/host-pressure/pool-fit.test.ts plugins/telegram/poll.test.ts src/trace/freshness-cli.test.ts src/ticket-mode/operator/sweep.test.ts src/ticket-mode/pool-merge-queue src/ticket-mode/run-scope src/ticket-mode/clone-install src/install/migration/standing-facts.test.ts src/install/doctor/rows src/install/herdr
```
