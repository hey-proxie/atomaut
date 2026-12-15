---
"agent-org": patch
---

refactor(tickets): the modules the tickets' reviewer loads moved out of row mode, into `src/ticket-mode/reviewer-gate/` and `src/reviewer-gate-sync.ts`, so a change to a row-mode module no longer runs the reviewer's tests in `check:changed` through them. Nothing a project does or sees changes, and the reviewer plugin's gate keeps its shape.
