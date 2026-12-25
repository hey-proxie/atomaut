Before a run starts, the board asks the code host whether it can push to each repository the run works in (HEY-392), through the new optional `canPushTo` (contract 5.4). A repository it cannot push to is held: the queued ticket is moved to the board that owns it, or its item says why not. `atomaut doctor` names a clone whose origin redirects.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/repo-holds/push-access.test.ts src/ticket-mode/repo-holds/away-moves.test.ts plugins/github/repository/push-access.test.ts src/install/doctor/rows/origin-rows.test.ts src/ticket-mode/worker-files/worker-brief.test.ts src/mcp/attention/repo-held.test.ts
npm run typecheck
```

Mutation: have `isAwaitingPushAnswer` in `src/ticket-mode/repo-holds/push-access.ts` return false, and the case "a pass does not start a run before the host has answered" fails.
