---
"agent-org": patch
---

A `needs a decision` verdict a person has answered, by a change to the ticket's Decisions or an ask their session answered, now gets a fresh review at the same head, with no round counted and whatever rounds are left. `review` with `restart: true` starts that re-review by hand. The reviewer is now known by the slug of the reviewer App the host declares, so a host whose App is not `a11ign-reviewer` has its verdicts read.
