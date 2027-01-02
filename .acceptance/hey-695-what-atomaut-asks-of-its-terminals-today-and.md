# HEY-695: ask real hc what atomaut depends on

Adds `node scripts/herdr-core/check.ts`, a development command that fetches Herdr Core 0.1.23 into a temporary folder, checks its sha256, starts an
isolated core, drives a fixture program through start, names, read, type, keys, exit, client gone, core restart, holder gone and events, prints one
line per case and removes what it started. It exits 1 on any `stops us`. Nothing in how atomaut runs changes. Linux only; it downloads from releases.herdr.dev.

The suite's config covers `src/` and `plugins/`, so the tests beside the command are run here.

Acceptance:

```bash
git diff --exit-code --stat origin/main...HEAD -- . ':(exclude)scripts/herdr-core' ':(exclude).acceptance'
node --import ./src/test-host/test-host-setup.ts --test scripts/herdr-core/*.test.ts
node scripts/herdr-core/check.ts
```
