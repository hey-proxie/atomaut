---
"atomaut": patch
---

The board now files the tickets a new-ticket run writes, so a tracker renaming its MCP tools cannot stop a ticket from being filed, and the run is granted no filing tool (HEY-285). Requests that failed with one cause are one `request-failed` item; `board_status` answers one request whole by id, `dismiss` takes request ids, and `write_tickets(retry_of)` asks a failed request again outside the daily cap.
