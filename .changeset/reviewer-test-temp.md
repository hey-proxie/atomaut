---
"atomaut": patch
---

A reviewer can run a pull request's test command as it is written. Its test runs make their directories in its own temporary directory, which its sandbox lets it write; the default place under `~/.cache` is read-only there, so the command died before its first test.
