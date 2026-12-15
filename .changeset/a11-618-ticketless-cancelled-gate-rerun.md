---
"agent-org": patch
---

The board reruns the cancelled run of a required check that blocks an approved, armed pull request no ticket holds, such as a Dependabot bump (a11ign/a11ign#5771 sat BLOCKED behind three cancelled `gate` runs and never entered the merge queue). The ticketless-pulls sweep applies the ticket path's rule: one run per sweep, on a quiet head, at most two reruns and three refusals at a head, and the tries are kept in `ticketless-reruns.json` of the state directory. When the board stops, it says so in its log and lists the pull request as a `ticketless-pull` signal.
