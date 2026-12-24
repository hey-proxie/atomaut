---
"atomaut": patch
---

A pull request a trusted review sends back while it is in the merge queue, or armed with auto-merge, is taken out and held until a review approves it, and so is one whose changed patch is being reviewed again (HEY-371). A removal the code host refuses, and a merge that happens all the same, are listed by `needs_attention`.
