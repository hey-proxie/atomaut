HEY-567, step 2 of 2: `pr:open create` sends nothing while the pull request of the branch in the run's `stack-base.json` is open, and sends once it has merged.

The block runs the check's cases, one for each verdict. On the base the module does not exist, so every case fails.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/pull-opening/stacked-base-check.test.ts
```
