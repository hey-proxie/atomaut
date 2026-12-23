---
"atomaut": patch
---

A queued run that waits long on files now reserves only the files it has waited on, not every file of its plan, so newer runs start on the rest. A run whose whole overlap is one file of pull requests in review starts beside them. `start_anyway` takes `who`, and every `atomaut mcp` tool refuses an argument it does not know (HEY-297).
