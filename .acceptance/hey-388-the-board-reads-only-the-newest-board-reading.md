The board reads every recent `board-reading` artifact of each repository it serves, not only the newest (HEY-388), through the new optional code host read `readArtifactFiles` (contract 5.3). A reading that a newer artifact replaced before the board's next read is still recorded and told.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/readings/sweep.test.ts src/ticket-mode/readings/state.test.ts plugins/github/workflow-runs/artifacts.test.ts
npm run typecheck
```

Mutation: have `artifactsIn` in `src/ticket-mode/readings/sweep.ts` read only `readArtifactFile`, and the case "a nightly reading and a CI-health reading, both published before one read, are both recorded and announced" fails.
