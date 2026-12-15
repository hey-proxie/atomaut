HEY-113: the stall detector does not list a queued run that waits on its blockers. A queued run held by an open blocker ticket (on the board or not, moving or idle), by the overlap with a run that holds its files, or by the reservation of an older queued run is waiting its turn: its stall, if any, is its holder's, reported once. A queued run that is unblocked and never started past the timeout is still listed, and so is one whose blocker was canceled or completed, whose plan or blockers could not be read, or that a session holds.

- `isHeldByWait` in `src/ticket-mode/stalls/detect.ts` replaces the "holder is moving" tests (`holdersOf`, `isMoving`, `isBehindOwnedReservation`). It mirrors the card's `Blocked` for tickets and files (`waitsOn`, `overlapWait`, `reservedBy`) and leaves the faults (`pathsFailure`, `blockersFailureNote`, `sessionWait`) as targets.

Acceptance:
```bash
npm run typecheck && npm run lint
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/stalls/detect.test.ts
```

`sweep.test.ts` also covers the written signal but reads the host token, so it runs in `check:changed` and CI, not here.

Mutation: make `isHeldByWait` return false, and the HEY-113 blocked-run tests and the A11-552 "moved 10 min ago" tests fail; make it return true, and the kept unblocked-run tests (`A11-552: a queued run whose last event is 4 h old is listed...`) and the HEY-113 canceled, completed and fault cases fail.
