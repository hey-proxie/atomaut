---
"atomaut": minor
---

The board keeps a pull request out of the merge queue while a round is queued or running for it: it puts `hold:board` on, turns auto-merge off and takes it out of the queue. The work gate and `arm-pr` no longer mark ready or arm a pull request a person drafted or took out of the queue.
