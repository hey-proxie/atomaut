The throwaway board of `loop-load` sweeps a temp base, a legacy temp root and memory folders of its own, not the host's (HEY-518).

Do not run the end-to-end file below against code with either variable removed unless it is in a sandbox: such a board sweeps the real `/tmp` and run folders.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/run-environment/legacy-temporary.test.ts src/ticket-mode/memory-folder/place.test.ts src/ticket-mode/loop-load/loop-load-temporary.e2e.test.ts
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/loop-load/loop-load-stand-ins.test.ts
```

Mutation: in `scripts/loop-load-stand-ins.ts` drop `...temporaryPlacesIn(dir),` from `environmentOf`, run only `loop-load-stand-ins.test.ts` (it starts no board), and its HEY-518 places test fails.
