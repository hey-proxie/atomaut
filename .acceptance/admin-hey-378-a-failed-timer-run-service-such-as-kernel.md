A drained kernel reboot deferred 36 hours or more after its first deferral (at one try a night, the third night) now fails `kernel-reboot.service`, so the board lists it. Every report of `--reboot` is one line. The listing of a failed timer-run service was already fixed by #2732 and is not changed.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/host-kernel/deferral-streak.test.ts src/host-kernel/drained-reboot.test.ts src/host-kernel/hang-settings.test.ts src/host-kernel/reboot-loop-and-read-back.test.ts src/ticket-mode/units-down/units-down.test.ts
```

Consumer-declaration: none -- no host file changes meaning. `kernel-reboot-deferrals.json` is a new file in the state directory that only `--reboot` reads and writes.
