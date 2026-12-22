A design note, with no product code (HEY-279): `docs/design/board-state-events-and-load.md` settles where the board's state lives, what comes by event and what is polled, how a write is made safe to repeat, how the board tells its own load, and the order of the steps. The commands check that it has at most 1,500 words, holds one flowchart, and is the only change apart from this folder.

Acceptance:
```bash
awk '{ words += NF } END { exit !(words > 0 && words <= 1500) }' docs/design/board-state-events-and-load.md
awk '/^```mermaid/ { charts += 1 } END { exit charts != 1 }' docs/design/board-state-events-and-load.md
git diff --name-only origin/main...HEAD | awk '$0 !~ /^(\.acceptance\/|docs\/design\/board-state-events-and-load\.md$)/ { bad = 1 } END { exit bad }'
```

Mutation: none -- the change is a document, and no test reads it.

Consumer-declaration: none -- no code, setting or file layout changes.
