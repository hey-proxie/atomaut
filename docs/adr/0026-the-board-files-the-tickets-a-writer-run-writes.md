# The board files the tickets a writer run writes

A new-ticket run used to file its own tickets with the tracker's MCP tools (A11-135). On 2026-12-22 the server had renamed them and every request failed for hours. The run now writes its tickets to its outcome and the board files them through its tracker source, so filing depends on an API the board already uses and the run needs no write access. The cost is an optional part of the tracker contract (`runFiling`, 1.15) and a second outcome format to keep.

A tracker without `runFiling` keeps the older path, where the run files with the tools its plugin names. The filing tool names stay in the manifest so that they are still refused by name.

Once the board has recorded the ids it will file under, a failed run is never queued again by itself: a ticket may be at the tracker.
