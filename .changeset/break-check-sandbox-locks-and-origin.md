---
"atomaut": patch
---

`atomaut break-check` shows its sandbox the host's `/proc/locks` and gives each copy the checkout's `origin` address, without credentials and with no way to push, so tests that read a lock's holder, and a board that asks for its repository, are no longer failed or left out with no fault. A copy's tests are given no variable that signs `gh` in.
