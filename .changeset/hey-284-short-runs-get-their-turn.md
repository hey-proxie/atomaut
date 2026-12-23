---
"atomaut": patch
---

A new-ticket request, an After-merge check run, the publish run and a stand-off's deciding round now take the next free slot before ticket runs once they have waited 5 minutes (a person's request at once), and may use the host's reserve for short work. `board_status` lists the queued ones with why each waits, and `needs_attention` lists one that has waited over 20 minutes (HEY-284).
