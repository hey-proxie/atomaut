---
"atomaut": minor
---

The ticket board listens to the open pull requests of runs with `gh event listen`, for a repository no webhook serves, and reads each one as soon as it changes. It needs no webhook, only an account GitHub has enabled for event subscriptions; without one the timers find the changes as before. `tickets.eventSources` also accepts `"gh-listen"`. The code host contract is 4.18, with the optional `listenToPull`.
