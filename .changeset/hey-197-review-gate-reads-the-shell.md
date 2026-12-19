---
"agent-org": patch
---

The pre-PR review gate no longer refuses a command that only mentions a push or a commit (HEY-197). It read a command a second time with every quote removed, so a search for a push, a heredoc body or a commit message that said push, and a pull request body that said commit counted as the call. It now reads what the shell would run, as the `check:changed` gate does. A quoted `git` word and a heredoc piped to a shell are still read as the calls they are, by both gates.
