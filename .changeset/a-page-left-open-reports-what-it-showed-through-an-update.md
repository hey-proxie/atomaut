---
"agent-org": minor
---

A page left open on the board now writes down what it showed through an update. When it shows Back it sends one record to the board's own service (`POST /api/page-reports`, a paired browser only): the page's name, the connection, the move from one version to the next, and the times it showed Updating, Slow and Back, kept for the last five updates. New command `agent-org ticket:page-reports [--json]` prints what the pages showed through the update to the version this host runs, read from that one file with no board key, no route called and nothing written; with no page reported it says so and exits 1. A verifier run's brief names it, and says that no page reported is not verified (`cannot-run-here`, needs `open-board-page`), never passed.
