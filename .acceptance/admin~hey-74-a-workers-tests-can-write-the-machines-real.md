HEY-74: a test run can no longer write the machine's real project settings. The runner lays its own fixture host and points `AGENT_ORG_HOST` at it, whatever the shell had; `node --import ./src/test-host-setup.ts --test <file>` does the same under `node --test`; a run during which a file of the live host changed fails; `doctor` warns when a settings folder under git has an uncommitted `project.json`; and the worker brief says why a worker's shell carries the variable.

The block runs typecheck and lint, then the tests this change adds or edits. The proof is three of them:

- `src/packaging/tests-never-reach-the-real-host.test.ts`: child runs under rstest and under `node --test`, each with a planted sentinel host in the shell. Nothing resolves to the sentinel, and a canary that writes it fails the run by name
- `src/test-host.test.ts`: the fixture host and the sentinel, case by case
- `src/install/settings-uncommitted.test.ts`: doctor's row on real temporary repositories

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts src/test-host.test.ts src/packaging/tests-never-reach-the-real-host.test.ts src/install/settings-uncommitted.test.ts src/install/doctor.test.ts src/install/house-notes.test.ts src/ticket-mode/live-host-rule.test.ts src/packaging/check-changed-selection.test.ts src/packaging/test-entry-refuses-in-clone.test.ts src/private-tmp.test.ts src/offline-fetch.test.ts
node --import ./src/test-host-setup.ts --test src/close-rows-full-form.test.ts src/prompt-session-sender.test.ts
```

Mutation: with `scripts/rstest/rstest.config.ts` put back to the base's, the two rstest cases of the guard fail; with `src/test-host-setup.ts` emptied, its two `node --test` cases fail.
