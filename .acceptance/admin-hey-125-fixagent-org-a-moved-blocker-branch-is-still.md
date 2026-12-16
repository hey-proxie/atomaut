When a stacked run's blocker branch moves, the board no longer merges it into (and pushes) the branch of a run a person stopped, one that concluded, or one whose ticket the tracker settled (HEY-125). The base merge and the restack already left those runs alone. Every other finished run with its workspace closed still gets the merge, with or without an open pull request.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool.test.ts -t "HEY-125|A11-150|A11-153: a merge"
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-restack.test.ts src/ticket-mode/board-view.test.ts
```

Mutation: in `src/ticket-mode/stack-rebase.ts` drop `&& !leftAlone(entry)` from `mergesMovedBlocker`, and "a moved blocker branch is not merged into the branch of a run a person stopped" fails on its first assertion (the merge is made and pushed).

Consumer-declaration: none -- no host file key, contract or stored state changes.
