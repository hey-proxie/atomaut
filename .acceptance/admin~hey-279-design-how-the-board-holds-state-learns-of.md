A design note, with no product code (HEY-279): `docs/design/board-state-events-and-load.md` settles where the board's state lives, what comes by event and what is polled, how a write is made safe to repeat, how the board tells its own load, and the order of the steps.

Acceptance:
```bash
note=docs/design/board-state-events-and-load.md
test "$(wc -w < "$note")" -le 1500
test "$(grep -c '^```mermaid' "$note")" -eq 1
test -z "$(git diff --name-only origin/main...HEAD | grep -v -e '^docs/design/board-state-events-and-load.md$' -e '^\.acceptance/')"
```

Mutation: none -- the change is a document, and no test reads it.

Consumer-declaration: none -- no code, setting or file layout changes.
