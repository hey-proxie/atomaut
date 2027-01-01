---
"atomaut": patch
---

`atomaut eval capture <KEY>` writes a past ticket as a private case under the state directory: what a builder may see apart from the merged diff, review comments and later fixes, with secrets redacted and anything missing flagged. `--check` reads a case back. It only reads the tracker and the code host, the board never starts it, and nothing else behaves differently (HEY-637, step 2 of 4).
