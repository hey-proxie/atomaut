---
"atomaut": patch
---

The auto-answer replay scores runs' own questions and reviewers' asks apart, each switch is held to its own score, and `scripts/collect-auto-answers.ts` rebuilds the set from the history. The session's answers keep the escalation item their ask named, and the replay holds back a question whose item is unknown (HEY-52).
