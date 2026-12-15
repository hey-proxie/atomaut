---
"agent-org": patch
---

The walk that follows relative imports now follows an import written after a `/*` or a `//` inside a string, so the check for what an Acceptance command needs and host-unit drift read the modules reached only that way. An Acceptance run can therefore be refused for a `gh` spawn in a module it did not read before. A regex literal that follows an `if`, `while`, `for` or `with` head, or starts its line after a block, is no longer read as a division, so a quote or a backtick in it no longer changes which later text counts as a comment.
