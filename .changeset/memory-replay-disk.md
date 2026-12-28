---
"atomaut": patch
---

The host test of memory leases waits for the machine's disk to be quiet before it asks for a lease, so a busy CI machine no longer fails it. Nothing changes in how the tool runs.
