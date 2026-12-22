---
"atomaut": patch
---

fix(board): a reviewer that retries a provider error (capacity, overload, rate limit) or shows no new output for 10 minutes is told to continue up to three times, 5 minutes apart, then retired and replaced, on `tickets.providers.reviewer.fallbackModel` when one is set; `review` with `restart: true` works on it, and one that is not recovered is listed in `needs_attention` (reviewer contract 2.4).
