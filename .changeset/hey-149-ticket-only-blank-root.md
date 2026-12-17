---
"agent-org": patch
---

A ticket-only host's blank project root is refused by name, and never read as the working directory (HEY-149). The readers of the project's switches, declaration, role briefs, settings and spec-block flag, and `primary:update`, refuse with a message that names the host file, says `ticket-only host` and says the host file names no `primary`; `primary:update --drift` says it asked nothing. A `gh` call aimed at a blank repository (`--repo ""`, `-R ""`, `GH_REPO=""`, an `api` path that starts `repos//`) or at no repository while the project declares none is refused before `gh` starts, so it no longer reads the repository of the directory the command was started in.
