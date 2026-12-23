# HEY-327, step 2 of 2: `filing_dismiss` takes any listed detector item

The dismiss route takes the id of a listed `workflow-not-starting`, `ticketless-pull`, `stalled` or `round-not-done` item, held or not, and the item's `act` shows that id. Of the ticket's 8 cases, the test now dismisses HEY-299 and A11-744 through the route with the ids their acts show, and A11-838's alone is left.

Acceptance:

```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/dropped-rounds/settled.test.ts src/ticket-mode/board-filing/listed-detectors.test.ts src/mcp/attention/board-signal-items.test.ts src/mcp/filing-tools.test.ts
```
