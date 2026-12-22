---
"atomaut": minor
---

A tracker near its limit is archived as soon as a count reaches 90% of it, and the board closes the tickets of finished `checked` runs (HEY-273). A `checked` outcome now says `"finished": true`, or `"finished": false` with `"left"` and `"who"`. The board completes a finished ticket unless a plan step, a partial or open pull request or an open sub-issue is left, and lists each ticket it leaves open in `needs_attention`, with the runs that did not say in one item.
