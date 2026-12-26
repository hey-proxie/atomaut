---
"atomaut": patch
---

The board no longer stops every start because one run that is held to a few cores has many waiting tasks. A load past the cores holds starts only while at least 80% of the processors are in use, and `check_in` and `board_status` say which figure decided and which run has the most runnable processes.
