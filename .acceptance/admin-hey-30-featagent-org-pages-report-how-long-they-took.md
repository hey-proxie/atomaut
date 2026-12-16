HEY-30: each page of the board sends one `POST /api/page-draws` once it has drawn: its name, `first-load` or `navigation`, the milliseconds from navigation start, and whether a skeleton showed. `ticket:ui` takes it from a paired browser only and appends it to `tickets/page-draws.jsonl` in the state directory, and `agent-org doctor` reads the last hour of that file into a "page draws" row. An hour with no report prints a "draw-report hour" warning instead, so the board's `doctor here "page draws"` window never passes on nothing.

The block runs the typechecks; the report's shape, file, route, doctor row and window check, with doctor's own tests and the board-key refusal (which this change does not touch); then the built UI: the page's own unit tests and the draw report in Chromium over a stand-in instance, for every page of the board.

On the base there is no `/api/page-draws` and no page sends a report, so `ui/test/draws/draw-report.page.test.ts` fails in all of its cases.

Acceptance:
```bash
pnpm install --frozen-lockfile && pnpm --dir ui install --frozen-lockfile
npm run typecheck && pnpm ui:typecheck
node --import ./src/test-host-setup.ts --test src/ticket-mode/page-draws.test.ts src/ticket-mode/page-draws-file.test.ts src/ticket-mode/ui-server-page-draws.test.ts src/ticket-mode/ui-server-page-reports.test.ts src/install/doctor-draws.test.ts src/ticket-mode/after-merge/observe-doctor-draws.test.ts src/install/doctor.test.ts src/ticket-mode/hook-board-key-verifier.test.ts
pnpm ui:build && pnpm --dir ui exec rstest run --config rstest.config.ts src/shell/draw-report src/shell/use-draw-report src/api/client.test test/draws
```

Consumer-declaration: none -- no host file key, contract or project declaration changes. The state directory gains one file.
