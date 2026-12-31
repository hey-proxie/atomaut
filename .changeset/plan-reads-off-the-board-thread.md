---
"atomaut": patch
---

A busy disk no longer holds the board while it reads a ticket's plan: briefing a reviewer, starting a run, seeding After-merge checks, routing a stand-off and reading a downloaded plan now read the files without waiting on the board's thread. The first pass after a restart still reads them synchronously; that follows.
