---
"atomaut": minor
---

The board keeps its state in a SQLite database, `tickets/board.db`, so a change writes the rows of one ticket and not a file of every ticket. The first start moves `queue.json` in and keeps the old file as `queue.v1.json`; `queue.json` stays as a short summary for other programs. The CI jobs of a ticket become a total once nothing reads them. To go back to an older release, stop the instance and run `atomaut ticket:queue-export` first.
