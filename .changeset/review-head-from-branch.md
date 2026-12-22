---
"@a11ign/agent-org": patch
---

A pull request whose `refs/pull/N/head` GitHub never made is reviewed from its branch, when the branch is at the head GitHub reports. A review checkout that stays refused for 15 minutes is now a `needs_attention` item with git's error, and the refusal itself quotes that error instead of `Command failed`.
