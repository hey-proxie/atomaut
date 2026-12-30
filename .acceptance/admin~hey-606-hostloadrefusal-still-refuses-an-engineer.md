The doc comment of `nextStarts` no longer names `hostLoadRefusal`, a function `9c12179f0` deleted. It states the load rule and that the board gives it the held load of HEY-451. Only a comment changes.

Acceptance:

```bash
bash -c '! git grep -n hostLoadRefusal -- src'
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/host-pressure/confined-load.test.ts
```
