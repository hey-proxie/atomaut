---
"atomaut": minor
---

A write GitHub refuses for a rate limit now fails with GitHub's own message and the time to run it again. Before, the `gh` wrapper said it was held and would be sent later, told the caller not to repeat it, and nothing sent it.
