---
"agent-org": patch
---

A pull request that names its ticket with the non-closing word now also carries `Closes: none — step <N> of <M> of <KEY>; <what closes it>` (HEY-185). The worker brief and the shipped house notes say so, `pr:open` accepts the line beside `Refs <KEY>` and a real `Partial:` line, and CI's `closes` report lets the ticket grammar judge a body that carries it, so a plan step's pull request no longer goes red in a repository that reads `Closes #N` or `Closes: none — <reason>`.
