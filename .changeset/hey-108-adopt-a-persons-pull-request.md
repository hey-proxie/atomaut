---
"agent-org": patch
---

A pull request a person opens for a ticket whose run ended `needs-human` with no pull request of its own (a lost push, say), with a `Closes` or `Refs` line naming the ticket, is now the run's: the board adopts it and its state, so its merge completes the ticket instead of leaving it at Needs you, and it is no longer listed as a ticketless pull request. A repository that was transferred lists its open pull requests under GitHub's own address, and the board compares pull request addresses in one canonical form, with the clone's configured name as a fallback in the ticketless sweep.
