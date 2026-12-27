---
"atomaut": minor
---

`atomaut break-check` works in any repository. Give it the test command after `--`, and the worker's own faults with `--faults <file.json>` (`name`, `path`, `old`, `new`; any language). Every fault is tried in a copy, as many at a time as the host's share allows, and a second run goes on where a stopped one was. `--report`, `--link` and `--fresh` are new. The worker's brief asks for it in every repository and forbids a fault in the real tree. A repository with `scripts/tests-reaching.ts` works as before.
