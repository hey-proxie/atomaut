The command table, `src/commands.ts`, names the two plugin programs it carries (`ticket:stack-live-check`, `voice:enrol`) with `pluginProgram(plugin, file)` instead of a relative path literal, so `check:changed` no longer reads them as imports (HEY-237 step 1 of 2). The values of `COMMANDS` are unchanged.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/packaging/selection-funnels.test.ts src/packaging/bin-commands.test.ts
node -e 'import("./src/commands.ts").then(({COMMANDS}) => console.log(COMMANDS["voice:enrol"], COMMANDS["ticket:stack-live-check"]))'
```

Mutation: put `"../plugins/voice/enrol-command.ts"` back in `COMMANDS`, and the new test in `selection-funnels.test.ts` fails, naming `plugins/voice/enrol-command.ts`.

Consumer-declaration: none -- no host file key or contract changes.
