---
"agent-org": patch
---

A test run of agent-org no longer sees the machine's live host file (HEY-74). The runner lays its own fixture project and points `AGENT_ORG_HOST` at it, whatever the shell had, and `node --test` does the same with `node --import ./src/test-host-setup.ts --test <file>`. A run that leaves a file of the live host changed fails. `agent-org doctor` warns when a project's settings folder is a git repository and its `project.json` has changes that are not committed, and the worker brief says why a worker's shell carries `AGENT_ORG_HOST`.
