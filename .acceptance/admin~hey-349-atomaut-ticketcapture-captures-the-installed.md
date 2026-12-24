# `ticket:capture` captures the worker's branch, and refuses another checkout

The worker brief told a worker to run `atomaut ticket:capture`, which is the installed release, so the PNG showed the released page. Step 5a now installs the UI, builds it and runs `node src/bin.ts ticket:capture` from the worktree. `ticket:capture` refuses inside a different atomaut checkout than its own, and names the captured checkout on stderr.

Acceptance:

```bash
set -eu
node --import ./src/test-host-setup.ts --test src/ticket-mode/capture-command.test.ts src/ticket-mode/worker-files.test.ts
node --import ./src/test-host-setup.ts --test --test-name-pattern="capture a changed page" src/ticket-mode/pool.test.ts
here="$PWD"
other="$(mktemp -d)"
mkdir -p "$other/src/ticket-mode"
printf '{"name":"atomaut"}\n' > "$other/package.json"
: > "$other/src/ticket-mode/capture-command.ts"
status=0
said="$(cd "$other" && node "$here/src/bin.ts" ticket:capture /settings 2>&1)" || status=$?
printf '%s\n' "$said"
test "$status" -eq 1
printf '%s' "$said" | grep -F "this would capture $here, not $other"
rm -rf "${other:?}"
```
