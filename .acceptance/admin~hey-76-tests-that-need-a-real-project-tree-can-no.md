HEY-76: the tests that need a real project tree run again, on purpose. `AGENT_ORG_TEST_PROJECT_TREE` names a checkout, and the test runner serves a clone of its committed `HEAD` in place of the fixture project; the host file stays the fixture's, and a run during which the named checkout's declarations changed fails. Unset, nothing changes. `.github/workflows/project-tree-tests.yml` runs the two test files against a11ign every week and on a pull request that touches them.

The block runs typecheck and lint, then the tests this change adds or edits, then the two files against a fresh clone of a11ign (the network is needed for that line). The proof is:

- `src/packaging/named-project-tree.test.ts`: child runs under rstest and under `node --test`, each naming a checkout made for it. The run reads a clone, a test that writes its project leaves the checkout as it was, a writer that goes round the clone fails the run by name, and a name that is no checkout fails before any test
- `src/test-host-project-tree.test.ts`: the clone, the refusals and the watch, case by case

Acceptance:
```bash
npm run typecheck && npm run lint
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/test-host-project-tree.test.ts src/packaging/named-project-tree.test.ts src/test-host.test.ts src/packaging/tests-never-reach-the-real-host.test.ts
node .github/scripts/workflow-paths.ts
rm -rf node_modules/.cache/hey-76-a11ign
git clone --quiet --depth 1 https://github.com/a11ign/a11ign node_modules/.cache/hey-76-a11ign
AGENT_ORG_TEST_PROJECT_TREE=node_modules/.cache/hey-76-a11ign node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/work-gate-a11ign-readers.test.ts src/ci-health-liveness.test.ts
```

Mutation: with the host file naming the checkout itself in place of its clone, the guard's "leaves the named checkout as it was" case fails; with `watchNamedTree` returning no paths, its two "changes the named checkout's declaration" cases fail.
