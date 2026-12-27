---
"atomaut": minor
---

A new switch, `tickets.autoAnswerReviews` (off by default), has a cheap model try a reviewer's `needs a decision` before it becomes a Needs-you card. When the reviewer recommends accepting a departure from a plan decision with no condition, and the model agrees, the reviewer's own words are written into the ticket's Decisions, marked automatic, and the head is reviewed again. A decision that opens `Overrules the automatic answer` marks it overruled. A person's decision that answers a reviewer's ask now counts in the day's `personAnswers`.
