---
"atomaut": minor
---

A run that only waits holds no slot: a `working` run with a `waitingOn` whose agent has been idle for more than 10 minutes no longer counts to the maximum, and goes on at once when its wait ends. A new `set_max` tool sets how many runs work at once, `board_status` says where that number comes from, and `check_in` names a run that has held a slot for over 2 hours doing nothing while another waits.
