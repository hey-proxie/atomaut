---
"atomaut": patch
---

The board's log no longer counts its own handled work as errors: a check it reran, a rerun that passed, a worker it woke, an action its operator took and an instance that is still starting are now logged as information.
