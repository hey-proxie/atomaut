`pr:open` names, and writes, the first acceptance file the base does not already hold. A later step of a numbered ticket reuses its branch, so the branch's own `.acceptance/<branch>.md` is already on the base and can only be modified, which is not an addition (HEY-222). The refusal now names `<stem>-2.md` (then `-3`, ...), says the earlier file is to be left alone, and writes the body only to the free path. An unreadable base keeps today's name.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/acceptance-file.test.ts
```

Mutation: make `freeAcceptanceFile` in `src/acceptance-file.ts` always return the branch's own file (drop the `onBase` check), and the `mainWith` test for an earlier step's file on the base and the `freeAcceptanceFile` unit test fail.

Consumer-declaration: none -- `freeAcceptanceFile` is internal to `pr-open`; no export or host key changes.
