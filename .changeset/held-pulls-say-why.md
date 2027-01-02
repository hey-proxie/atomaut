---
"atomaut": minor
---

Every pull request the board holds now says why, in one comment on it that is edited in place, and `GET /api/pulls/held` lists each with what it waits for. Changes requested on a pull request are looked for every 30 seconds, so their round is queued within a minute or the board says why not. A code host may add the optional `setPullNotice` (code host contract 5.21); one without it gets a comment when a hold starts and one when it ends.
