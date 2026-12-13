---
"agent-org": minor
---

`agent-org doctor` and onboarding check the Linear team for what the board needs, and create what is missing. Two rows are new, `tracker states` (the planned and working states the settings name) and `dependency epic`, and `ticket label` now creates a label when the team has none like the one wanted. `doctor --fix` creates them and `doctor --dry-run` says what it would create. Onboarding asks before each creation, default yes; a profile run creates without asking. The update service never creates anything.

After this release, `doctor --fix` on a project whose `tickets.dependencyEpic` is unset creates an epic named "Dependency updates" in the team and writes its key. The tracker contract is 1.14: `TicketSource.setup` is optional, and a tracker without it gets a warning that it cannot be checked.
