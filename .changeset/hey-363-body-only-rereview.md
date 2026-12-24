---
"atomaut": minor
---

A pull request sent back only for its body is reviewed again with no new commit: `review(restart: true)` starts it, `follow_pr` does so itself, and a feedback round queued for the old verdict is dropped on approval. `pr:open` no longer sends an empty After merge section: it refuses one in a partial pull request and takes the heading out of any other (HEY-363).
