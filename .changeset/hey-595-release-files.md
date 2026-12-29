---
"atomaut": minor
---

A run whose code is merged and that only waits on outside work (a fleet job or lease, a CI run, a session ask) no longer holds its files (HEY-595). It keeps only those it still has unmerged, so a queued ticket behind it starts by itself. When the run wakes it takes back every path no other run holds; an edit or push of one that another run has is refused, and the worker can wait for it with `{ "file": "<repo>:<path>" }`. A waiting card now says why the file is still held, and `atomaut doctor` prints a `file waits` row for each day.
