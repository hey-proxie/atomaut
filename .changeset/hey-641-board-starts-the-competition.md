---
"atomaut": minor
---

With `tickets.competitive` enabled, the board builds a hard ticket twice before its worker starts: one whose plan says `**Strategy:** competitive`, or whose last two runs ended with no outcome or a crash. The worker starts from the winner's patch, no winner asks a person, and the outcome record carries what the builds cost. It is off by default, and nothing changes without it.
