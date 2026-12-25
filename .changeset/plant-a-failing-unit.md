---
"atomaut": minor
---

`atomaut ticket:plant-failure` makes one harmless systemd user unit fail, waits up to a minute for `atomaut errors` to list it, and clears it, so an After-merge check that asks for a planted failure can be run: a check parked on `plant-failing-unit` is given to a verifier run. It takes no argument. Exit 0: listed and cleared; 1: not listed within a minute, or not cleared; 2: an argument was given; 3: it could not plant or read.
