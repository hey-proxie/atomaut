## Decisions (the planner, 2026-12-26)

* **Decision:** The plan narrows "Expected: a Partial ready-pr run with a changes-requested PR is answerable by respond, and the tracker state set by set_state is honoured.". It reads: "A partial ready-pr run with a changes-requested pull request is answerable by respond, and the tracker state set by set_state is honoured, except that the predicate leaves out drafts." Why: Respond on drafts is Approve, which does nothing on a Completed ticket, so offering it would be a button with no effect
