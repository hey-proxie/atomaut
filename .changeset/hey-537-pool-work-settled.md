---
"atomaut": patch
---

A pool keeps a register of the passes, the tracker refreshes and the run-end work it starts and does not wait for. The pool tests wait until it is empty before they remove a test's folder, so a late write no longer makes the folder again and fails the whole suite.
