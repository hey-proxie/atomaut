---
"agent-org": minor
---

A ticket-only host (a `tickets` block, no `primary`, no projects) that sets `tickets.messaging` now has a `liaison` seat that the board starts and keeps alive, in the host's herdr session (`tickets.herdrSession`). About once a minute the board reads `tickets.messaging` from the host file: when messaging is on and no `liaison` is listed it opens one with the board's tools (`agent-org mcp`) and starts it, it starts it again after it dies, and when messaging is off it closes it, working or not. The seat's brief ships with the tool: it reads the board before it answers, replies only through `chairman:reply`, and says back any change it will make and waits for a yes. A host with a project is unchanged: the row-mode tick owns the liaison there. `docs/guide/voice-cut-over.md` has a section for a ticket-only host: where messaging is set, how the seat starts, how to check it and how to go back.
