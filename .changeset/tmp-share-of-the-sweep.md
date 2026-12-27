---
"atomaut": patch
---

The board's clean-up of `/tmp` gets a turn in every pass, even while old run directories hold more than a pass can remove: `/tmp` is swept first with at most 100 of the pass's 500 removals, and the run directories have what it does not use. A pass that uses all of its share on run directories is logged once an hour, as information.
