HEY-94: the board reads a run's background work from the run's transcript (`transcript-background.ts`, with the same `liveBackgroundWork` the Stop hook uses) before it reads the pane. An idle run whose `working` note names a shell, and whose transcript shows that shell ended, reads Waiting for `BACKGROUND_GONE_MS` and then `Stalled: background work gone since it said: <reason>`, In progress, and the worker is prompted once. The pane fallback counts `N background tasks`, and a run whose transcript shows a background agent running is not stalled although its pane counts none.

The block runs typecheck and lint, then the new tests (the transcript reader, the `watchWorking` rule, the pool's reading of a run, the pane's counts) and the existing A11-85 and A11-236 pool tests unchanged.

On the base, the stalled-after-the-grace tests and the controls that need the transcript fail.

Acceptance:
```bash
npm run typecheck && npm run lint
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/transcript-background.test.ts src/ticket-mode/pool-background-over.test.ts src/ticket-mode/queue.test.ts src/ticket-mode/background-work.test.ts src/ticket-mode/pool.test.ts
```
