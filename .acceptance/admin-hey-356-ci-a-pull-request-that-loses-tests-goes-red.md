A pull request that loses a test title goes red in CI unless its body says why. A new `test-titles` job, needed by `gate`, compares the titles of the merge base with those of the head from git blobs. The reviewer's prompt has a rule that checks a claim that tests are kept against it.

Acceptance:
```bash
! node src/test-titles/test-titles-cli.ts --base 2d9c2d399^1 --head 2d9c2d399 > /dev/null
node src/test-titles/test-titles-cli.ts --base 2d9c2d399^1 --head 2d9c2d399 | grep -c '^gone: ' | grep -qx 416
node src/test-titles/test-titles-cli.ts --base 2d9c2d399^1 --head 2d9c2d399 | tail -n 1 | grep -qx 'Tests-removed: 416 -- <why>'
node src/test-titles/test-titles-cli.ts --base 6aa1df497^1 --head 6aa1df497
node src/test-titles/test-titles-cli.ts --base 8e627bb9e^1 --head 8e627bb9e
npx rstest run --config scripts/rstest/rstest.config.ts src/test-titles src/ci-changeset-on-push.test.ts src/ci-one-run-per-push.test.ts plugins/atomic-reviewer/tests-kept-rule.test.ts plugins/atomic-reviewer/prompt.test.ts plugins/atomic-reviewer/port/start-prompt.test.ts
```
