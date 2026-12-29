---
"atomaut": minor
---

A verifier run on the log store's host can search another host's journal (HEY-582). `atomaut ticket:journal --host=<name> --match=<text> --since=<time>` prints the matching lines of every level, and exits 3 when the store cannot show the whole window. On a board with a log store, an After-merge check parked on `<host>-journal` is given to a verifier run.
