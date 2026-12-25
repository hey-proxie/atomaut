---
"atomaut": patch
---

`atomaut doctor`'s GitHub rows no longer call the API without a token, and a rate limit is a `WARN` with the time to retry instead of a failure.
