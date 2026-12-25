---
"atomaut": minor
---

The board reads every recent `board-reading` artifact of a repository, not only the newest, so a reading that was replaced before the next read is no longer lost (HEY-388). Code host contract 5.3 adds the optional `readArtifactFiles`.
