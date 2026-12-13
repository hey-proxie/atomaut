---
"agent-org": minor
---

`agent-org doctor` and onboarding check GitHub for what the board needs. Two rows are new: `project board <owner>#<number>`, for each board `project.json` declares, and `app <role> on <owner>`, for each App the host declares on each owner of a `code[]` repository. `doctor --fix` creates a missing board (or takes the open project of the same title) and writes its number into `project.json`; onboarding asks first, default yes, and a profile run creates without asking. A missing or suspended installation is reported with its install link.

After this release, `agent-org doctor` exits 1 on a host where a declared board is missing or cannot be read (the scheduler App needs Projects: read and write; a `gh` account needs the `project` scope), or where a declared App is not installed, or is suspended, on a `code[]` repository.
