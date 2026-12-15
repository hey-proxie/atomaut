HEY-22: a page left open on the board writes down what it showed through an update, and `agent-org ticket:page-reports [--json]` prints it, so A11-217's After-merge check ("the next auto-update shows Updating, then Back, on a page left open") can be verified by a run that cannot hold a page open or read the board key.

When the page shows Back it sends one record to `ticket:ui` (`POST /api/page-reports`, a paired browser only): its name, the connection, the move from one version to the next, the screens it showed (Back, Updating then Back, or Updating, Slow then Back) and their times. The record is checked key by key, so it holds views and times and nothing else. `ticket:ui` keeps the last five updates (ten pages each) in `<state>/tickets/page-reports.json`. The page keeps the record in its tab and sends it with `keepalive`, so it outlives the reload after Back, and sends it again from the next page if the board did not answer; the board keeps a record once.

The block runs typecheck and lint, then the record's rules (what it holds, a resend kept once, five updates and ten pages), the command's (the update to the running version with its times, no page reported, a damaged file, nothing changed on disk), the route's (paired browser stores; the key gets 403; neither gets the pairing answer; an extra key, a foreign origin and an oversized body are refused; no connection is called), the hook's (the command is let through; the key file and the pairing routes are still refused) and the brief's. The page's own tests (the model, the hook through the real shell, the client) run under the UI package.

On the base there is no `ticket:page-reports`, so its tests do not load, and the brief's assertion fails. The hook's refusal assertions pass there too: the hook is not changed.

Acceptance:
```bash
npm run typecheck && npm run lint
node --import ./src/test-host-setup.ts --test src/ticket-mode/page-reports.test.ts src/ticket-mode/page-reports-command.test.ts src/ticket-mode/ui-server-page-reports.test.ts src/ticket-mode/hook-page-reports-read.test.ts src/ticket-mode/after-merge/verify.test.ts src/packaging/bin-commands.test.ts
pnpm --dir ui exec rstest run --config rstest.config.ts --project components src/updating src/api
```
