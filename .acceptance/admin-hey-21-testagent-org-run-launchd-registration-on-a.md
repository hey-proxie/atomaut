A workflow, `launchd-macos`, registers the instance service three times against real launchd on a GitHub-hosted macOS runner (HEY-21, for A11-224): a first registration, a repeat with the same plist, and a repeat with a changed plist (the tool root, so the program path, differs). It then stops the service and checks the label is gone. A runner with no gui domain fails the job and names the domain without running a registration. It runs on manual dispatch, nightly, and on pull requests that change the launchd service code, the check script or the workflow, and is not part of `ci.yml`'s `gate`. The check's logic is tested on Linux against a fake launchd; the real run is the workflow's own run on this pull request.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/launchd-macos-check.test.ts src/packaging/launchd-macos-workflow.test.ts && node .github/scripts/workflow-paths.ts
```

Mutation: drop the `requireLoaded` call after run 1 in `launchd-macos-check.ts` and the `startDoesNothing` control fails; add `push:` to the workflow's `on:` and the trigger case in `launchd-macos-workflow.test.ts` fails.

Consumer-declaration: none -- no host file key or contract changes.
