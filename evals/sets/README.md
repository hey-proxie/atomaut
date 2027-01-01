# Eval sets

Each file is a set the worker eval replays (`docs/run-eval.md`). `first.json` holds ten small agent-org tickets, each completed by one merged pull request on a single plan step, picked on 2026-11-16 (A11-431): two `doctor` and `github` fixes, five ticket-mode fixes, one test fix and one feature. Each `baseSha` is the merge base of the pull request's base and head, the commit its merged diff starts from.

`pilot.json` is not a set of the worker eval, which takes at most 10 tickets. It is the pilot of `atomaut eval` (`docs/guide/evaluation.md`): the 20 newest merged tickets of this repository that captured with nothing missing on 2027-01-01 (HEY-637), among those with one merged pull request that completes them and changed a test (the last 250 merged pull requests were looked at). Two were refused by capture for a secret it could not redact (HEY-598, HEY-590). Each `baseSha` is the case's pre-work commit, the parent of the pull request's oldest commit.
