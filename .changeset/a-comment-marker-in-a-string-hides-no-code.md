---
"agent-org": patch
---

A `/*` or a `//` inside a string, template or regex literal no longer counts as the start of a comment, so the code after it is read again: by the check for what an Acceptance command needs (`token`, `corpus`, `history`), by host-unit drift's search for a `gh` spawn, by the tree-wide guard discovery and by the installed tool's imports. An Acceptance run can therefore be refused for a `gh` spawn it did not see before. A `// no-token:` declaration now holds when the named call appears only inside a string. The walk that follows relative imports still uses the toolchain's stripper, so an import written after such a string is still not followed.
