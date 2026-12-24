# HEY-362: the offline install of the tool is cheap for pnpm 10, and a stopped install says so

The install in `installed-layout.test.ts` was not hung. pnpm 10's packer expands each `!…*.test.ts` entry of `files` to one ignore rule per test file, so it slowed with every file until it passed the 120 s limit. The patterns are now `src/.npmignore` and `plugins/.npmignore`. A run the limit kills reports `pnpm add was stopped after 120 s`, and the nine tests that need the install are skipped when it fails.

Acceptance:

```bash
node --import ./src/test-host-setup.ts --test src/packaging/installed-layout.test.ts src/packaging/installed-layout/bounded-install.test.ts src/packaging/installed-layout/package-files.test.ts
npm run typecheck
```
