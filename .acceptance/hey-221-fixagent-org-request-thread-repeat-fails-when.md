The load script's throwaway instance now says why it did not start. A child killed by a signal counts as having exited (the wait no longer polls a dead port for 60 s), and every start failure carries the last 16 KiB of the instance's stdout and stderr; a timeout also names the last read of `/api/queue` (status, or the error and its code), both ports and that the instance still runs. The duplicate-port half of the ticket was fixed earlier by `portApartFrom`.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/loop-load-start.test.ts src/ticket-mode/loop-load-routes.test.ts src/ticket-mode/loop-load-fetch.test.ts
```

Consumer-declaration: none -- `scripts/loop-load.ts` is a measuring script; `timedRead` gains an optional field and `awaitAnswerOrExit` is newly exported.
