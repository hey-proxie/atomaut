# HEY-393: name each paperwork hold, and read a Region written as one sentence

`check_in` names each pull request held for paperwork, `pr` prints its misses, a followed one held for 5 minutes is a `needs_attention` item, and a `## Region` folder may follow a lead-in and end in a full stop.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/paperwork/misses.test.ts src/ticket-mode/paperwork/gate.test.ts src/mcp/check-in/check-in-tool.test.ts src/mcp/pull-tools.test.ts src/ticket-mode/board-routes/run-changes-route.test.ts src/ticket-mode/pull-routes/pull-route.test.ts src/ticket-mode/paperwork/read.test.ts src/ticket-mode/pull-opening/pr-open-ticket.test.ts src/packaging/pr-open-region.test.ts
```
