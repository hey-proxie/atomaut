---
"agent-org": minor
---

A pull request that departs from a decision of the plan and shows the decision's premise is false no longer loops on requested changes: the reviewer posts `needs a decision` (a comment review, `pr-review-verdict <n> needs-decision <file>`) and the run reads Needs you with both readings. Answer with `add_decision` on the ticket, and the head is reviewed again. A worker is told to ask for that decision before it pushes a departure. Code host contract 4.9 (`Review.body`) and reviewer contract 2.3 (`rereview.askedDecision`) add optional fields.
