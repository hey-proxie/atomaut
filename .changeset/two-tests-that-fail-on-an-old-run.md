---
"atomaut": patch
---

Two tests no longer fail for a reason outside the change under test: the claim-refusal test does not meet this checkout's releases, and the suite-slot test's lock holder does not give up when the test's own probe holds the lock.
