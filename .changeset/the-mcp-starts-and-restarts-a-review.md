---
"agent-org": minor
---

`agent-org mcp` has a `review` tool (`pull`, `confirm: true`): the board starts its reviewer on the pull request's current head, or says why it does not (the head has a review, a reviewer already, or checks that have not settled green). With `restart: true` it retires a reviewer that started and never reviewed, one stuck on a dialog for example, forgets it and starts another; a reviewer herdr lists as working is not retired. It is refused to every ticket run, as is the board's route behind it.
