The heavy-commands line of the brief (`HEAVY_COMMANDS_LINE`) has one new sentence: a long command over many independent items can grow when the host turns calm, with `atomaut budget run --elastic` and `atomaut budget share`.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/brief-common-shell.test.ts
```

Mutation: remove the new sentence from `src/ticket-mode/brief-common.ts`, and the HEY-143 test's two assertions on the whole line fail.

Consumer-declaration: none -- no host file key or contract changes; one sentence of brief text.
