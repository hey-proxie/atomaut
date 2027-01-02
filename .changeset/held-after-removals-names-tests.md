---
"atomaut": minor
---

A pull request held after three removals from the merge queue now says which tests failed and what ends the hold, on its card, in the held list and in `check_in`, and is no longer raised as "money, access or security". `release_pr` with a reason ends this hold: the three removals stop counting and the arm bot is asked. Without a reason it is refused, and a pull request that something else still holds is answered "Still held:", never "released" (HEY-693).
