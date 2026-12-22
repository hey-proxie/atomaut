On a tracker with an issue limit, the board files findings into the room left under it (all but 4%, most severe first) instead of holding them all from 90%, asks for an archive pass again at later counts while the count stays past the mark, and `filing_release` says when a filing stays held by the limit (HEY-293, step 1 of 2).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/tracker-upkeep src/ticket-mode/board-filing src/ticket-mode/ticketless-pulls/hand-off-sweep.test.ts src/mcp/filing-tools.test.ts
```

Mutation: make `filingRoom` in `src/ticket-mode/tracker-upkeep/filing-room.ts` answer 0 from 90% of the limit, and "HEY-293: at 234 of 250 the 6 most severe of 8 findings are filed" in `sweep-drain.test.ts` fails.

Consumer-declaration: `tracker-upkeep.json` gains the optional `lastArchived`, `split` and `queued`; a record without them is read as before.
