---
"agent-org": minor
---

A ticket for a repository that moved is no longer filed on the old board. `file_ticket` takes `repo` (a clone key) and, for a moved repository, files on the board whose connection lists where it went in `repos` (new in `connections.json`), or refuses and names it; what a worker found on its path is filed there the same way. Each queued run held for a moved repository is now one `needs_attention` item, and the new `move_ticket` tool moves it to the owning board, cancels it here and removes it from the queue in one call; a run with an open pull request or merged plan steps is left for you to move by hand.
