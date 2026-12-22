`atomaut update` no longer warns that both cache directories are there when the old `~/.cache/a11ign` holds only `lab-jobs`, which the lab's `run-job.yml` recreates, or nothing. Any other entry still warns, and neither directory is touched.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/install/state-dir-migration.test.ts src/packaging/state-dir-spelled.test.ts
```
