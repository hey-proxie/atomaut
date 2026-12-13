HEY-8, step 2 of 3: doctor and onboarding check the tracker's team for what the board needs, and create what is missing. The tracker contract gains an optional `setup` (1.14), which the Linear plugin implements. Doctor has two new rows, `tracker states` and `dependency epic`, and `ticket label` now creates a label. A repair that creates something runs from `doctor --fix` and from onboarding after a yes (a profile run is the yes), never from the update service.

The block runs typecheck and lint, then the tests this change adds or edits. The proof is three of them:

- `plugins/linear/index.test.ts`: an empty team fails the two state and label rows and warns about the epic, the repairs create all three, and the update leaves them
- `src/install/onboard.test.ts`: onboarding a new Linear team asks for each creation and ends with every tracker row ok; a declined offer creates nothing; a profile run creates without asking
- `plugins/linear/setup.test.ts`: what each setup operation sends to Linear

Linear is a stub in all of them. No call was made to the live Linear API.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts plugins/linear/setup.test.ts plugins/linear/index.test.ts plugins/linear/conformance.test.ts plugins/github-issues/conformance.test.ts plugins/github-issues/source.test.ts src/plugins/fakes/tracker.test.ts src/install/onboard.test.ts src/install/doctor.test.ts src/ticket-mode/plugins-api.test.ts src/ticket-mode/fault-injection/fault-tracker.test.ts src/packaging/project-vocabulary.test.ts
```

`src/install/onboard-demo.test.ts`, `src/plugins/built-in.test.ts`, `src/plugins/registry.test.ts`, `src/plugins/health.test.ts`, `src/plugins/cli.test.ts` and `src/ticket-mode/server.test.ts`, whose edits are the contract version alone, are left to CI's suite, which runs them.

Mutation: none -- no mutant run; the new tests name rows, operations and offers that do not exist on main
