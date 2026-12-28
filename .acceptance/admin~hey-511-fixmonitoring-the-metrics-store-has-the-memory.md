The metrics store has 512 MB, and `atomaut update` applies a changed `compose.yaml` to the store: once, recreating only the containers whose settings changed, keeping the volumes, and putting the file before it back when the store does not stay up (HEY-511, step 1 of 2).

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/monitoring/store-settings/store-settings.test.ts src/monitoring/install.test.ts
```

Mutation: make `refreshStoreSettings` return at once and the apply cases of `store-settings.test.ts` fail, as does the store step of `unit-node.test.ts` (CI runs it: it needs git history); set `mem_limit` of `victoriametrics` back to `128m` and the limit test of `install.test.ts` fails.

Consumer-declaration: none -- no host file key or contract changes.
