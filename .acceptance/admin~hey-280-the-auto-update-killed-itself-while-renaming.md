The board lists an auto-update that is not registered, does not run or has not checked for an hour, starts one whose rename was cut short, and leaves one a person turned off alone; `board_status` and `doctor` do not say what is newest from a check older than an hour (HEY-280, step 2 of 2). `src/ticket-mode/auto-update-watch/reads.test.ts` runs it on the host of 2026-12-19.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/auto-update-watch src/mcp/host-lines.test.ts src/mcp/attention/lanes.test.ts src/install/update-safety.test.ts src/install/service.test.ts src/install/service-rename-migration.test.ts src/install/onboard.test.ts src/install/doctor.test.ts
```

Mutation: in `src/ticket-mode/auto-update-watch/reads.ts`'s `stateOf`, drop the `hasOldUnit` line, and "HEY-280: on the host of 2026-12-19 the board starts the auto-update once, which registers its timer and removes the old unit, and the item goes" fails.
