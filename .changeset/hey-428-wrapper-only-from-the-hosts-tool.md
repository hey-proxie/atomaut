---
"atomaut": patch
---

The `gh` wrapper is written only when the host file's `tool` is the tool that is running (HEY-428), so `host:check --json` given an old host file no longer points every `gh` at an old checkout. `host:check --help` and `host:install --help` now print the usage.
