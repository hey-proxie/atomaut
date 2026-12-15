---
"agent-org": minor
---

New command `agent-org onboard:transcript <dir>`: runs the real `onboard` twice, as Linux and as macOS, against a stand-in machine (the prompts are driven with a terminal's keys, Linear and the code host are stand-ins, and every program answers from memory, so nothing is spawned) and writes what a person sees into `<dir>/onboard-linux.txt` and `<dir>/onboard-macos.txt`. It prints the two paths and changes nothing on the host, so a verifier run can read A11-222's flow, including where each platform keeps the Linear key, without a laptop.
