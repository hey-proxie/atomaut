---
"atomaut": patch
---

The kept-page test of a ticket request's Stop waits for the request's own read before it leaves the page, so it no longer fails on a busy machine.
