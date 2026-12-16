A trace turn names the tool call its `toolMs` measured (`toolCall: { tools, commands }`, HEY-134), with each Bash command cut to a head of at most 3 words, and `node src/trace/check-time.ts` sums the check time per run from it. The ingest state is version 7, so stored turns are read again.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/trace/command-head.test.ts src/trace/tool-call.test.ts src/trace/check-time.test.ts src/trace/ingest-state.test.ts
```

Mutation: in `turnsOf` (`src/trace/store.ts`), store `toolCall: null` on every turn, and `tool-call.test.ts` fails on the first assertion of `toolCall`.

Consumer-declaration: none -- no host file key changes. A turn in the trace store gains one field, and a turn stored before it is read as unknown.
