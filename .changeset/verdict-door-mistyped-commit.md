---
"atomaut": patch
---

The verdict door no longer drops a review whose first line names a mistyped commit id: when GitHub knows no such commit and the reviewer's checkout is at the pull request's head, the door writes that id into the verdict and posts it.
