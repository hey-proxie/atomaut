---
"atomaut": minor
---

A core that nobody named and that its lease has not used for 60 seconds is now lent instead of booked: the next command that asks is given it, and the lender takes it back when it is busy. This covers commands that named no `--jobs`, `check:changed` suites, `break-check` and leases taken outside a run. A `--jobs` you pass yourself is kept. `atomaut budget` says which leases have cores lent, and a new figure `atomaut_cores_lent` counts them; `atomaut_cores_leased` counts booked cores only.
