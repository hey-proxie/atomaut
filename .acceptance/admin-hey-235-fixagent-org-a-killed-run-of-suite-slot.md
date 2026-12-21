# HEY-235: a stopped slot holder in suite-slot-hold.test.ts is resumed by a process that outlives the run

The `exit` case of `src/packaging/suite-slot-hold.test.ts` starts a detached resumer (`sh` in its own process group, sends `SIGCONT` after `RESUME_AFTER_S`) before it sends `SIGSTOP` to the holder, and resumes the holder and kills the resumer in a `finally`. Test-only; nothing in `src/` changes.

The second line first checks the CONTROL (without a resumer the stopped holder stays `T` after its owner is killed), then runs the resumer command as the test spawns it, with a 2 s delay.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/suite-slot-hold.test.ts
bash -c 'set -eu; sleep 60 >/dev/null 2>&1 & owner=$!; sh -c "while kill -0 \$1 2>/dev/null; do sleep 0.2; done" x "$owner" >/dev/null 2>&1 & holder=$!; sleep 0.5; kill -STOP "$holder"; kill -KILL "$owner"; wait "$owner" 2>/dev/null || true; sleep 1; case "$(ps -o stat= -p "$holder")" in T*) ;; *) echo "FAIL control: holder not stopped"; exit 1 ;; esac; setsid sh -c "sleep \$1; kill -CONT \$0 2>/dev/null" "$holder" 2 >/dev/null 2>&1 & for _ in $(seq 1 20); do ps -p "$holder" >/dev/null 2>&1 || { echo "PASS: resumed, saw its owner gone, exited"; exit 0; }; sleep 0.5; done; kill -KILL "$holder"; echo "FAIL: still stopped after the resume delay"; exit 1'
```
