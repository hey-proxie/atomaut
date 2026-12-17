---
"agent-org": minor
---

A run can hand the ticket writer a request itself (HEY-161). `agent-org mcp` has a `write_tickets` tool (`request`, `mode: "quick"`, `placement: "auto"`, `confirm: true`) that posts to `/api/writer` and answers the id of the request that call made. `POST /api/writer` takes an optional `agent`: such a request is held by `tickets.filing.dailyCap` (counted as one ticket in an append-only log of agent requests, so a request dismissed before the filing pass still counts) and by a full tracker, answered 429, and `/api/writer` answers the new request's `id` beside the list. A ticket run never calls the tool: it writes `writer-request.json` (an array of at most 3 `{ "request": "..." }`) in its ticket's folder, and the board's filing pass queues each entry once, within the same cap. Ticket mode's run instructions tell a run to do that instead of asking the person to curl `/api/writer`.
