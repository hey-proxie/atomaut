A bare `gh api <path>` of a binary file arrives whole through the host's `gh` wrapper, instead of as nothing with exit 0, and an ETag entry the fault left with no body is no longer asked with (HEY-669).

Acceptance:

```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/gh-read-cache src/packaging/gh-wrapper src/packaging/host-project/host-project-paths.test.ts
```
