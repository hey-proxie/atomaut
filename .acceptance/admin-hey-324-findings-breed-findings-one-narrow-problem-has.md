A filed finding keeps its line of descent. From the second generation on, a finding about the same file or symptom as its parent is filed to the backlog, is not queued by the board, and shows in `needs_attention` as one line for its chain. A finding the board queued starts after every waiting ticket with a priority. A ticket whose Decisions say no further ticket of a kind is wanted has such findings dropped. Security and data-loss findings keep today's way (HEY-324).

Acceptance:
```bash
for f in replay line subject declined exempt; do node --import ./src/test-host-setup.ts --test "src/ticket-mode/board-filing/descent/$f.test.ts" || exit 1; done
node --import ./src/test-host-setup.ts --test src/ticket-mode/self-queued/after-priority.test.ts
```

Mutation: in `src/ticket-mode/board-filing/descent/placement.ts` answer `parked: false` in `placeOne`, and the replay test fails.

Consumer-declaration: none -- no host file key or contract changes. The filing ledger gains the optional `descent` and `descentCheckedAt`.
