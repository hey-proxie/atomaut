---
"atomaut": patch
---

`break-check`: a test command that starts with `pnpm` runs in the copies with no network, from your corepack cache. A command given after `--` that fails or runs no test with no fault in place now ends the check after that one run, with its reason first and exit code 3.
