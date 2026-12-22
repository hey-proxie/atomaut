---
"atomaut": patch
---

The board writes its queue file only when the queue changed. It wrote the whole file on every update, up to 3 times a second with the same content, which kept a large board's disk busy enough to hold back runs and reviews. A change made only of readings (a tracker state, a pull request's head, CI runs) is joined with the next ones and saved at most every 2 seconds; everything else, and every answered write, is still on disk before the board goes on. The file has no indentation now, which makes it over a quarter smaller.
