# HEY-327, step 1 of 2: settled rounds and notices are left out of `round-not-done`

A dropped `feedback` or `asked` round is no item once its merged head was approved after what was asked with no inline comment left open, or when it was queued for a notice alone. A notice queues no feedback round. Of the ticket's 8 cases, the test lists A11-838's alone; HEY-299 and A11-744 carry a dismissal mark there until step 2 lets `filing_dismiss` set it.

Acceptance:

```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/dropped-rounds/settled.test.ts src/ticket-mode/board-notices.test.ts src/ticket-mode/read-feedback.test.ts
```

# HEY-327, step 2 of 2: `filing_dismiss` takes any listed detector item

The dismiss route takes the id of a listed `workflow-not-starting`, `ticketless-pull`, `stalled` or `round-not-done` item, held or not, and the item's `act` shows that id. Of the ticket's 8 cases, the test now dismisses HEY-299 and A11-744 through the route with the ids their acts show, and A11-838's alone is left.

Acceptance:

```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/dropped-rounds/settled.test.ts src/ticket-mode/board-filing/listed-detectors.test.ts src/mcp/attention/board-signal-items.test.ts src/mcp/filing-tools.test.ts
```
