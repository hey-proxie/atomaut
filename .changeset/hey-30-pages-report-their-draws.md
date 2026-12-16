---
"agent-org": patch
---

Each page of the board now reports how long it took to draw, and whether it showed a skeleton, to the board's own service, and `agent-org doctor` shows the last hour of it as a `page draws` row. The row fails when a page's first loads had a p95 over 1000 ms, or when moving between pages showed a skeleton. An hour in which no page reported prints a `draw-report hour` warning in its place. Nothing on any page looks or behaves differently.
