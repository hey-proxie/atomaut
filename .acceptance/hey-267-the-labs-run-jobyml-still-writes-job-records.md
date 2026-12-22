`atomaut state:path <entry>` prints where one state entry lives on this host, so a process outside atomaut (the lab's `run-job.yml`) can ask instead of spelling the directory (HEY-267, step 1 of 2). It prints `stateEntryPath(<entry>)` and a newline, from any directory, from the host file the `ticket:*` commands are handed.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/state-path-command.test.ts src/bin.test.ts src/public-interface.test.ts src/packaging/bin-commands.test.ts src/packaging/state-dir-spelled.test.ts
```

Mutation: in `src/bin.ts`'s `programEnv`, return the inherited environment for `state:path`, and "HEY-267: state:path answers from a directory that holds no project" fails.

Consumer-declaration: the command name `state:path` is added to the declared interface (`src/public-interface.test.ts`); no host file key changes.
