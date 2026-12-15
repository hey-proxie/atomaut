---
"agent-org": patch
---

The restack after a stack member merges no longer pushes the default branch into the pull request of a run a person stopped, one that concluded, or one whose ticket the tracker settled, when the board holds a record of the stack. A stack the board found without a record was already left alone for these runs. Such a member is not closed as empty either. A ticket the tracker settles while the sweep is reading is neither pushed to nor closed.
