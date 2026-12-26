# HEY-453: a pane that closed before the terminal subscribed is not an error

The terminal's `herdr events: pane_not_found: pane <id> not found` is counted as info, by the board's rules and by Vector. Every other `herdr events:` failure stays an error.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/monitoring/own-journal/own-journal.test.ts
```

Mutation: remove `unit === TERMINAL_UNIT &&` before `SHAPE_RULES.paneGone` in `rules.ts`, and "the shared cases are counted as Vector counts them" fails on `b.service`.
