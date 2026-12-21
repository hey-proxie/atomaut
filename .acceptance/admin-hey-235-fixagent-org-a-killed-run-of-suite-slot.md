# HEY-235: a stopped slot holder in suite-slot-hold.test.ts is resumed by a process that outlives the run

The `exit` case of `src/packaging/suite-slot-hold.test.ts` starts a detached resumer (`sh` in its own process group, sends `SIGCONT` after `RESUME_AFTER_S`) before it sends `SIGSTOP` to the holder, and resumes the holder and kills the resumer in a `finally`. Test-only; nothing in `src/` changes.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/suite-slot-hold.test.ts
bash scripts/acceptance-resumer.sh
```
