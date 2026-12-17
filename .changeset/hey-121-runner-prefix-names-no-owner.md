---
"agent-org": patch
---

An After-merge line that begins `Runner: agent.`, `Runner: board.` or `Runner: person.` names no owner (HEY-121). Its comment and its row on the person's list say who runs the check, "run by an agent", "run by the board" or "run by the person", from the plan's recorded runner, where they read "(Runner)". Checks already stored with the owner "Runner" read the same way; nothing stored is rewritten.
