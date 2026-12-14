HEY-80: no import cycle holds both a row-mode module and a ticket-side module. The cycle of 129 modules is cut at three edges: the chairman's provenance string and the self-test's state readers are leaf modules, and the two programs row mode spawns are named by their `agent-org` command (`src/command-program.ts`). `src/packaging/row-mode-cycle.test.ts` fails on the tree before this change.

The block runs typecheck and lint, then the guard, the cycle finder's and the command's cases, and the messaging and chairman-answer tests that pass unchanged.

Acceptance:
```bash
npm run typecheck && npm run lint
node --import ./src/test-host-setup.ts --test src/packaging/row-mode-cycle.test.ts src/lib/import-cycles.test.ts src/command-program.test.ts
node --import ./src/test-host-setup.ts --test src/messaging/selftest.test.ts src/messaging/record.test.ts src/work-gate-chairman-answered.test.ts
```
