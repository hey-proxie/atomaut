---
"atomaut": patch
---

A run can no longer start `agent-org ticket:pair` or `atomaut ticket:pair` (HEY-240). The hook let the command through, and it prints a code that pairs a browser, or the worker terminal, as the person. It is now refused for workers, verifiers and planners, behind `env`, a bare assignment, `npx`, `timeout` or `ssh`, or from its file. `agent-org mcp` and `A=b atomaut mcp` are refused too.
