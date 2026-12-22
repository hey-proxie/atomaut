---
"atomaut": patch
---

The board knows the new names of Linear's MCP tools (`CreateIssue`, `RetrieveEntities` and the rest), so a new-ticket run files again and workers and verifier runs read the tracker again (HEY-285). The old names work as before, no host file needs an edit, and a tool the board does not know stays refused.
