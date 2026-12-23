---
"atomaut": minor
---

The board reads a person's draft or manual dequeue of a pull request, says who holds it on the run's card, keeps `hold:board` on it and asks the arm bot for nothing until a person marks it ready or queues it, or a new commit is reviewed. `auto-arm.yml`'s `arm-approved` job skips such a pull request too (code host contract 4.15, `PullRecord.holdEvents`).
