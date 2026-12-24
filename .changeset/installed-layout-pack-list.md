---
"atomaut": patch
---

Installing atomaut with pnpm 10 is several times faster: the package now excludes its test files with a `.npmignore` in each folder, not with `!` patterns in `files`. No test file ships, as before.
