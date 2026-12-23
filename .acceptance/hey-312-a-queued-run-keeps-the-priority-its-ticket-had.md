# HEY-312: a queued run follows its ticket's priority as the tracker holds it now

A ticket raised to urgent, or lowered, while its run waits moves in the start order at the board's next refresh. The priority comes back in the `texts` read the board already makes; a tracker that gives none changes nothing.

Acceptance:

```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/start-order/ticket-priority.test.ts plugins/linear/linear.test.ts plugins/github-issues/source.test.ts
```
