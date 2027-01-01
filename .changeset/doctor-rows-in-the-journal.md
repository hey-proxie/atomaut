---
"atomaut": minor
---

Each board writes its `atomaut doctor` rows to its own journal once a UTC day, and a board with a log store gives its verifier run `<host>-doctor` for each host whose rows it holds, so an After-merge check about another host's doctor is decided with `atomaut ticket:journal`.
