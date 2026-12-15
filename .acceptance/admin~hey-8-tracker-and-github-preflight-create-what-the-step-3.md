HEY-8, step 3 of 3: doctor and onboarding check GitHub for what the board needs. The GitHub plugin adds two kinds of row. `project board <owner>#<number>` covers each board `project.json` declares, and its repair creates a missing one and writes GitHub's number into `project.json`. `app <role> on <owner>` covers each App the host declares on each owner of a `code[]` repository, and gives the install link where one is missing.

The block runs typecheck and lint, then the tests this change adds or edits. The proof is two of them:

- `src/install/onboard.test.ts`: a profile run on an empty Linear team, with an organisation that has no project board, ends with every doctor row ok, the board created and its number written
- `plugins/github/preflight-checks.test.ts`: each row passing and failing, the board's creation and the write, a refused permission, and the install link

GitHub and Linear are stand-ins in all of them. No call was made to live GitHub or Linear.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts plugins/github/preflight-checks.test.ts plugins/github/app-token-installation.test.ts plugins/github/app-token.test.ts plugins/github/index.test.ts src/install/onboard.test.ts src/install/doctor.test.ts src/install/doctor-repair.test.ts src/ticket-mode/json-edit.test.ts
```

Mutation: none -- no mutant run; the new tests name rows, a repair and minter modes that do not exist on main
