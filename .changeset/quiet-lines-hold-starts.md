---
"atomaut": minor
---

The board starts no new ticket in an organisation while its GitHub Actions jobs have waited longer than `tickets.githubLineMinutes` (15 by default, 0 for no hold), and starts them again once the line is short. `check_in`, `board_status` and the host's monitoring give the figures. `tickets.openPullLimits` limits the open pull requests of a repository, off unless set. Code host contract 5.19 adds the optional `readJobLine`.
