HEY-32: `agent-org herdr:restart-check <dir>` starts a scratch herdr in a transient user unit, puts two stand-in runs in it, restarts that unit, runs the board's own restart pass (`readRestart` and `resumeAfterRestart`) over them once, and writes `runs.json`, `cards.txt`, `log.txt`, `serve-status.txt` and `summary.txt` into `<dir>`. The host's herdr, its unit, its queue and the tailnet serves are not changed.

The block runs typecheck and lint, then the command's tests and the command table's test. The tests stand in for `systemd-run`, `systemctl`, `herdr` and `tailscale`, so the block needs neither herdr nor systemd. Then it is the mutation check: in a scratch worktree of this branch it deletes the `resumeAfterRestart(` call and runs the first scenario, which must fail on the missing resume prompt.

The live run (a real herdr 0.9.3 and a real transient unit) is not in the block; the pull request body quotes it.

On the base there is no `herdr:restart-check`, so the new tests do not load.

Acceptance:
```bash
npm run typecheck && npm run lint
node --import ./src/test-host-setup.ts --test src/install/herdr-restart-check.test.ts src/packaging/bin-commands.test.ts
MUTANT="$(mktemp -d)" && git worktree add --quiet --detach "${MUTANT:?}/w" HEAD && ln -s "$PWD/node_modules" "${MUTANT:?}/w/node_modules" && sed -i.orig '/await resumeAfterRestart(ctx, status);/d' "${MUTANT:?}/w/src/install/herdr-restart-check.ts"
! grep -q 'await resumeAfterRestart' "${MUTANT:?}/w/src/install/herdr-restart-check.ts"
(cd "${MUTANT:?}/w" && node --import ./src/test-host-setup.ts --test --test-name-pattern 'they are resumed' src/install/herdr-restart-check.test.ts > mutant.txt 2>&1); test $? -ne 0 && grep -q 'lacks the resume prompt sent once' "${MUTANT:?}/w/mutant.txt"
unlink "${MUTANT:?}/w/node_modules" && git worktree remove --force "${MUTANT:?}/w" && rmdir "${MUTANT:?}"
```
