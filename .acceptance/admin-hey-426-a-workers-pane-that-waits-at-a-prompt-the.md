A prompt herdr refuses because it is waiting for the agent (`agent_blocked`, `agent_not_ready`), sent by a sender that sends it again, is one info line. Every other refusal, and text that is never delivered, is an error. Ansible's record of a command it starts and its clean recap are info.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/herdr-agents/prompt-refusals.test.ts src/herdr-agents/herdr-runner.test.ts src/ticket-mode/pool-resume/pool-decline-lost.test.ts src/ticket-mode/pool/prompt-refusal-levels.test.ts src/monitoring/own-journal
```
