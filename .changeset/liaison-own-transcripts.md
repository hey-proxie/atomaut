---
"agent-org": patch
---

A ticket host's liaison is no longer `/compact`ed before every message. The size check before an order read every Claude Code transcript on the machine and took the newest that mentioned "You are `liaison`" anywhere, so any session that quoted the liaison was taken for its window, found over the threshold, and the liaison was compacted before each spoken message, which added seconds to every voice turn. On a ticket host it now reads only the liaison's own transcripts.
