The board's process turns V8's collection of WebAssembly code off before it serves (HEY-650, nodejs/node#66366). The tests show that the setting stops the collection in the board's stage threads, and that the board's program makes it first.

Acceptance:
```bash
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/server/wasm-code-collection.e2e.test.ts
```
