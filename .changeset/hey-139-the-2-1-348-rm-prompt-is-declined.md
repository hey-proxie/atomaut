---
"agent-org": patch
---

A run stopped on Claude Code 2.1.348's "Dangerous rm operation" prompt from a background subagent is now answered No and told to guard the path, instead of being left for a person. That version writes a key hint on the same line as the tool heading, which hid the prompt's box from the board. A command with blank lines in it is now quoted whole, so the message keeps the warning and its advice. A prompt the board cannot parse is also read by the warning's fixed text, when its question, Yes and No choices and key hint end the pane.
