The request thread writes each minute's loop p99, live runs and page read times to `loop-minutes.jsonl` in the state directory, and `agent-org doctor` prints the last hour of it as the `event loop` and `page reads` rows, with no board key. The board closes a `doctor here "<row>"` window over them and cites the figures.

What proves it: `src/install/doctor-loop.test.ts` (the rows), `src/ticket-mode/loop-minutes.test.ts` (a restart keeps the hour, and a real request thread server writes the reads it answered), `src/ticket-mode/after-merge/observe-doctor-loop.test.ts` (the window passes with the figures, never passes an hour with no live run, and waits for a read begun after its end), `src/ticket-mode/hook-board-key-verifier.test.ts` (the key stays refused), `src/install/doctor.test.ts` (doctor reads the file the instance writes).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/install/doctor-loop.test.ts src/ticket-mode/loop-minutes.test.ts src/ticket-mode/after-merge/observe-doctor-loop.test.ts src/ticket-mode/hook-board-key-verifier.test.ts src/install/doctor.test.ts
```

Consumer-declaration: none -- two doctor rows and a file in the board's own state; no public interface changes.
