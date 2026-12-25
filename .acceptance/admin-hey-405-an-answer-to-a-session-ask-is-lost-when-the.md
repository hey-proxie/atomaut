# HEY-405: an answer to a session ask stays the run's until its worker has been told it

The board records when an answer was handed to the worker (`toldAt` in `session-answers.json`). An untold one also answers the same ask declared again by the same run, goes with the next wake with its ask when the run declared other words, and is never handed over twice. `answer_session_ask` says whether the run is waiting or at work.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/pool/pool-session-wait.test.ts src/ticket-mode/session-asks/told-answers.test.ts src/ticket-mode/session-asks/session-answers.test.ts src/ticket-mode/wait-on/wait-prompt.test.ts src/mcp/action-tools.test.ts
```
