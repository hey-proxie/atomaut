---
"atomaut": patch
---

A test run with a test file that has no result is red (HEY-577). `check:changed` fails a run that exits 0 with no report or without a result for a file it asked for, a run the suite slot ends idle names the files that had not finished, `check:changed` included, and the reviewer is told that a run with no `VERDICT pass` line did not pass. Moves to `@hey-proxie/toolchain` 0.21.0.
