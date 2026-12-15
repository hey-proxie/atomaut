---
"agent-org": patch
---

A reviewer's `needs a decision` note no longer stays on a run's card after the question is over. The card now goes at the first watch that reads the head approved, or reads the pull request merged or closed, without waiting for the reviewer's next look or for the tracker to say the pull request merged. A merged or closed pull request also owes no reviewer-dialog note. The verdict door now posts a `needs-decision` once for a head and body: a repeat of the standing question, with the same text, posts nothing, sets no attribution status and exits 0.
