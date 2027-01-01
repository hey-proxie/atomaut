`atomaut eval capture <KEY>` writes a past ticket as a versioned, sanitized case under the state directory, with what a builder must not see held apart, and `--check` reads it back (HEY-637, step 2 of 4).

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-eval/capture/capture.test.ts src/ticket-eval/command.e2e.test.ts plugins/github/pulls/past-pull.test.ts
```
