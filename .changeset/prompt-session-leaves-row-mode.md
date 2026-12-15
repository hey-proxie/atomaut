---
"agent-org": patch
---

refactor(tickets): what `prompt:session` takes from row mode (the handoff queue, the order clock, the context reset and its text, the seat's allowance and the canary flag it reads) moved into `src/ticket-mode/seat-prompt/`, so `prompt-session.ts` is out of the import cycle with row mode and a change to a row-mode module no longer runs its tests through it. Nothing a project does or sees changes: the handoff queue file, the exit codes and the refusal texts are the same.
