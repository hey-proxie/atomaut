A queued new-ticket, check, publish or deciding run takes the next free slot before ticket runs once it has waited 5 minutes (a person's request at once); `board_status` lists the queued ones with why each waits, and `needs_attention` lists one waiting over 20 minutes (HEY-284).

`fill.test.ts` fills a board, keeps ticket runs ready and frees slots: the waiting short run starts first. `short-runs-status.test.ts` reads the lines of `board_status` and the item of `needs_attention`.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/short-run-turn/fill.test.ts src/ticket-mode/short-run-turn/turn.test.ts src/mcp/short-runs-status.test.ts src/mcp/attention/short-run-waiting.test.ts
```

Consumer-declaration: none -- no host file or queue field changes meaning.
