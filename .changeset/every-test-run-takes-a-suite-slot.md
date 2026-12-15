---
"agent-org": patch
---

The two-suites-at-a-time limit now holds for every test run: both rstest configs take a suite slot before a worker starts, so a bare `rstest run` waits like `check:changed` does, and a waiting run names each holder's ticket. `typecheck` and `ui:typecheck` run at `nice -n 15 ionice -c 3`. The work tick's own gate runs are deferred to a later tick while both slots are held, and a waiter that cannot see a holder's process still names its ticket. `node src/suite-slot-hold.ts report` says who held the slots and what ran outside them.
