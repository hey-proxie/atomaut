---
"agent-org": minor
---

New command `agent-org herdr-move:transcript <dir>`: runs `start herdr --move` three times on a stand-in Mac (launchctl, herdr and `ps` answer from memory, nothing is spawned) and writes what each prints into `<dir>`: the four steps and the result line, a server that never answers in the unit (step 4's refusal, naming the log and the fix), and a unit whose start never settles (step 3's time-out message). It prints the three paths and changes nothing on the host, so a verifier run can read A11-225's move without a Mac.
