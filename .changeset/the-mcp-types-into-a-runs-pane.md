---
"agent-org": minor
---

A person's session can drive a run's terminal through `agent-org mcp`. `pane_input` (`confirm: true`) types into the pane of a running run, or of a finished one that still holds its workspace: exactly one of `text` (one line, submitted; refused while the pane shows a dialog), `keys` (such as `esc` to interrupt) or `choice` (one choice of the dialog the pane shows, by all its words or its first ones, such as "Yes, I accept"). The board records what was typed in its log and the run's, with the leak patterns redacted, and answers the screen after. `close` (`confirm: true`) closes the workspace a finished run still holds, so `retry` can start it again. `needs_attention` lists a running run whose agent has sat idle at its prompt for over 10 minutes (`idle-at-prompt`). Both new tools are refused to every ticket run, under any server name; `pane` stays read only.
