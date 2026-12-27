# Four lines that are no fault are info (HEY-465)

A run scope refused because the pane's process had ended is info. A link refused because a ticket is archived is said once, as info. tailscaled's `http: proxy error: context canceled` and PowerShell's two lines of a `pwsh` ending are info. Their neighbours stay errors.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/run-scope/scope.test.ts src/ticket-mode/run-scope/cap-pane.test.ts src/ticket-mode/board-filing/sweep.test.ts plugins/linear/tracker-writes.test.ts src/monitoring/own-journal/own-journal.test.ts
```
