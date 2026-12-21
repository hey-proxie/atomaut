The plugins' deps, the registry and the removal log stop loading modules they do not use (HEY-237 step 2 of 2): row mode's own code host and `fakePluginDeps` hand messaging and publishing helpers that refuse by name, `realPluginDeps` hands the real ones, the six contract versions are in `src/plugins/contracts/versions.ts`, `FAKE_TRACKER_WRITING` is in `src/plugins/fakes/tracker-writing.ts`, and `OWNER_FILE` and `worktreeOwner` are in `src/worktree-owner-file.ts`.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/packaging/selection-funnels.test.ts src/plugins/active.test.ts plugins/telegram/index.test.ts
```

Mutation: put `import { messagingHelpers } from "../../messaging/plugin-helpers.ts"` back in `src/plugins/fakes/deps.ts`, and `selection-funnels.test.ts` fails naming the chain to `src/messaging/plugin-helpers.ts`.

Consumer-declaration: none -- no host file key or contract changes.
