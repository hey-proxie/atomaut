---
"agent-org": patch
---

A watch that starts a stand-off round now keeps what it did about the run's other pull requests in the same pass. The arm bot is no longer asked a second time at the same head, the wait for an approved pull request to queue counts from the first ask, and a red check is not rerun twice.
