---
"atomaut": patch
---

A finding routed to the board that owns a moved repository is searched for on that board before it is filed (HEY-218). The sweep sends `unlessCovered: true` with it, and the owning board's filing route files nothing when one of its open tickets, or one closed in the last 7 days, already names the title: it answers that ticket's key, which the sending board records as it does a filed one. A search that fails or a tracker that cannot search is a refusal, and the sending board tries again later. A person's `file_ticket` is filed as asked.
