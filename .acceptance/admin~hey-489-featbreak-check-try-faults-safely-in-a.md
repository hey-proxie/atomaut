`atomaut break-check` works in a repository with no `scripts/tests-reaching.ts`, given the test command after `--`, and takes a file of the worker's own faults. Every fault is made in a copy, so SIGTERM or SIGKILL in the middle of one leaves the working tree as it was, and a second run goes on.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/break-check src/ticket-mode/brief-text/break-check-rule.test.ts
```

Consumer-declaration: none -- no host file key or contract changes; new options of one command and the worker brief's text.
