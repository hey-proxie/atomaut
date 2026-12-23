`ticket:worktree` installs a new worktree's dependencies, `check:changed` starts from the main clone's typecheck and lint caches, and `suite-slot-hold.ts report` prints when it is started through a symlinked folder (HEY-298, step 2 of 3).

Measured once each in a scratch clone of this branch on the host (16 cores, shared), whole program and whole tree:

| Fresh worktree | typecheck | lint |
|---|---|---|
| unseeded | 31.2 s | 39.3 s |
| seeded | 4.9 s | 2.6 s |

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/worktree-ready/install.test.ts src/ticket-mode/worktree-command.test.ts src/packaging/check-changed-warm-caches.test.ts src/packaging/check-changed-lint-and-typecheck.test.ts src/packaging/suite-slot-hold.test.ts
```

Mutation: in `worktree-command.ts` set `installed` to null instead of calling `install`, and four cases of `install.test.ts` fail; compare `argv[1]` unresolved in `startedAs`, and the symlink case of `suite-slot-hold.test.ts` fails.
