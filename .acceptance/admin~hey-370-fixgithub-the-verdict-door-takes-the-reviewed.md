The verdict door mends a commit id GitHub does not know. When the reviewer's checkout is at the pull request's head, it writes that id into the verdict's first line and posts. A real commit is judged by its patch as before, and a checkout elsewhere is refused.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/door-refuses-stale-head.test.ts
```
