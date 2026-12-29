The program's own code holds no non-null mark (`!`). An optional operation of a tracker or code host is called only where `hasFeatures` has shown it is there, so a missing check does not compile. A value that is there for a reason the type checker cannot see is asked for with `present`, which throws "expected <what>, and there is none". Everything the program does is as before, but for cases that crashed: `askUpdate` in `held-pull-update.ts` answers "the code host cannot update a branch", and `commentFoundOnce` and `readPeople` throw an error that says what is missing. `break-check` reads the cgroup once less for each trial. `repeated-writes.ts` is moved out of `tracker-write-route.ts` unchanged. No existing test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node_modules/.bin/tsc --noEmit -p tsconfig.json
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/plugins/has-features.test.ts src/plugins/boundary.test.ts src/plugins/code-host-answers.test.ts src/plugins/tracker-answers.test.ts
```
