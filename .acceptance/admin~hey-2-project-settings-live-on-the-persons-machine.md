HEY-2: a project's settings can be kept on the machine, apart from the repository they point into. The host file's `projects[].settings` names the folder that holds the project's `.agent-org/`; `projects[].checkout` keeps naming the repository. A path under `.agent-org/` is read in the settings folder, and every other relative path, git, worktrees, `beforeTick` and `primary:update` use the checkout. A host that names no `settings` reads everything from its checkout, as before.

The block runs typecheck and lint, then the tests this change adds or edits. Among them is `src/project-settings-end-to-end.test.ts`. It splits the fixture project into a settings folder and a checkout, as atomaut's is on ai-server, with a host file naming both. Then it starts a fresh process against that host. The case fails unless:

- the checkout and settings are the ones named
- the declaration is read from the settings folder
- the lane file `docs/lane-ownership.json` is read from the checkout
- `primary:update` moves the checkout
- the role briefs are under the settings folder

Its control runs the same host with no `settings`, and that process refuses on `<checkout>/.agent-org/project.json`. That refusal is what `main` does with the split host.

The `acceptance-file` case checks that a board capture committed under `.acceptance/captures/` is not counted as a second acceptance file.

History: full

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts src/project-settings-end-to-end.test.ts src/outside-reports.test.ts src/packaging/host-tool-install.test.ts src/project-config.test.ts src/crash-recover.test.ts src/acceptance-file.test.ts
```

`src/project-settings-apart.test.ts` holds the unit cases (path rule, refusals, each reader). It is not in this block: its imports reach `declaredGhAccount`, which the acceptance job has no token for. CI's suite runs it.

Mutation: none -- no mutant run; each changed test file was run against main's code (this branch's test files on a detached origin/main) and fails there, which is the red each test owes
