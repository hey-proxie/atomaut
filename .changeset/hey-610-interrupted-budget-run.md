---
"atomaut": patch
---

An interrupted or cut-off `budget run` now ends everything its command started, and a whole lint the budget gives no lease no longer runs without one (HEY-610).

- A signal to `budget run` goes to every process its command started, what is left gets `SIGKILL` after 5 s, a command's scope is killed, and only then is the lease given back.
- Output that is lost (a write that fails, or a pipe with no reader left) is an interrupt, answered with 130.
- A budget run that a signal ended before it started its command is a stop, never a reason to run without a lease.
- A whole `lint` or `lint:types` the budget gives no lease says so and exits 1. `lint` books 3 GB instead of 2.
