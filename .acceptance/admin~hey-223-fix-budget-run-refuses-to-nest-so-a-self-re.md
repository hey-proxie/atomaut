`atomaut budget run` now refuses to start inside another `budget run` (HEY-223): it tells its child `ATOMAUT_BUDGET_RUN=<pid>:<name>`, and a nested `run` (that marker, or only `ATOMAUT_BUDGET_JOBS` from an earlier release) exits 1 at once with `budget run: already inside budget run <name> (pid N); the child must not re-launch itself`, taking no lease and starting nothing. A script that re-launches itself under `budget run` can no longer chain.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/jobserver/budget-command.test.ts src/ticket-mode/jobserver/budget-nesting.test.ts
```

Mutation: restore `if (deps.env[JOBS_ENV] !== undefined) return deps.run(command, deps.env);` in `run()`, and both HEY-223 unit tests and the real-process test fail.

Consumer-declaration: none -- no host file key or contract changes.
