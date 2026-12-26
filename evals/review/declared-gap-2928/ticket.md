# fix(board): a partial ready-pr run whose PR has changes requested cannot be answered (respond, retry and close all refuse)

On the a11ign board, A11-710 finished with outcome ready-pr and reason "Partial, step 2 of 3" while its PR (#145) had changes requested. The board marked it completed in the tracker, then: respond refused ("completed in the tracker, so there is nothing to respond to", even after set_state In Progress), close refused (no workspace), retry refused ("would only make its pull requests again"). The Owner had to file A11-724 to continue. Same family as HEY-191 and HEY-202. Expected: a Partial ready-pr run with a changes-requested PR is answerable by respond, and the tracker state set by set_state is honoured. Done when: a test with that state accepts respond. Budget 2 h.

## Decisions (Daniel, 2026-12-19)

* **Decision:** filed this ticket through agent-org mcp
