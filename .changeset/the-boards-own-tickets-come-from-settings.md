---
"agent-org": minor
---

The board no longer reads a11ign's tickets or repositories on another project (HEY-8). Two new host settings replace the built-in values, both editable on the Settings page: `tickets.dependencyEpic`, the ticket whose team the board's own tickets are filed in, and `tickets.toolRepository`, the `owner/name` the tool's own defects are filed against. Unset, the board files no such ticket and says so once in its log. The row path takes the tool's repository from the project declaration's `agent-org` entries, and does without it where there are none.

**On a machine whose board filed these tickets before this release, set both and restart the board**, or it files none. For a11ign: `"tickets": { "dependencyEpic": "A11-251", "toolRepository": "a11ign/agent-org" }` in the host file.
