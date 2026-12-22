---
"atomaut": patch
---

A new-ticket request that failed and that the board does not ask again, such as one whose one retry also failed, is now one `request-failed` item in `needs_attention`, with its failure and its text, so it is not lost (HEY-285). Dismiss the request on the board to clear it.
