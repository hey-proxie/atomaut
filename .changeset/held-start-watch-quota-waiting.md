---
"atomaut": patch
---

The pressure watch no longer stops a run's command for CPU waiting that another scope's quota caused: it takes each scope's throttled share off the waiting before it judges a CPU hold. An idle scope with a quota now reads as throttled 0% and not as unknown.
