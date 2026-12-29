`pr:open edit <n>` without `--repo` is of the repository the checkout's `origin` names (HEY-593). It is settled once, before any check, and carried as `--repo`, so the head, the state and the send name one repository. A number that is another branch's pull request is refused, naming this branch's own open one. A directory whose `origin` names no GitHub repository is refused with what to do. `--repo` wins.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/pulls/pr-open-edit-repository.test.ts src/pulls/pr-open-edit-repository.e2e.test.ts
```
