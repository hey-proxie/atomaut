# HEY-380: a decision added during a planner's round is held

A planner's round (at the round cap, or for a stand-off), queued or running, is now followed like a talk session: its agent is told nothing, and a change of the Decisions is held. If the pull request merges before the round ends, the change is listed as one `round-not-done` item. A planner's round the board stops and queues again keeps the held change.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/pool-ticket-text/pool-decisions-change.test.ts src/ticket-mode/pool/pool-planner-round-decisions.test.ts src/ticket-mode/dropped-rounds/held.test.ts
npm run typecheck
```
