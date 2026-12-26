---
"atomaut": patch
---

`atomaut budget run` gives one core to a command it knows runs one process at a time (`python -m unittest`, `node --test --test-concurrency=1`, `pnpm install`, `tsc`) when no `--jobs`, `--min-jobs`, `--single` or `--elastic` is given. `--single` now means one core also without `--memory`, and `atomaut budget --help` prints the usage.
