---
"atomaut": minor
---

A reviewer that can give no verdict says why, and the board acts on it. The reviewer writes `review-blocked.json` in its checkout instead of a GitHub issue; the run's card and the pull request's line show the reason. When the acceptance is at fault the worker is asked once to change it, and otherwise `needs_attention` lists the pull request. The board starts no other reviewer for that commit until a new one is pushed, a review is posted, or `review` is called with `restart: true`.
