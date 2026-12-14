---
"agent-org": patch
---

fix(tickets): every After-merge check names who runs it, and the oldest waiting check gets the next free check run. A line that begins "On <machine> after …" reads that machine as its owner, a line that names no one says "run by the board", "run by an agent" or "run by the person" instead of "owner not named", and a ticket's Run detail says why an agent check has no run.
