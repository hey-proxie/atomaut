---
"agent-org": patch
---

A push refused because the branch's pull request is in a merge queue, or has merged, no longer holds the repository (HEY-188). The board tells the run its pull request is queued or merged and to finish, or refile from `origin/main`. Every repository hold now shows in `needs_attention` at once as a `repo-held` item with the queued runs it holds, and a queued run held by a repository is no longer listed as stalled. A `push` hold clears itself when the holding ticket is Done or its pull request merged.
