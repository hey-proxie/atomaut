---
"atomaut": patch
---

The log collector on the host that receives other hosts' lines has a memory limit of 256 MB instead of 128 MB, so a burst no longer gets it killed, and a sending collector posts at most 1,000 lines at a time. `atomaut update` now also replaces the collector's unit, and removes a memory limit set by hand on it when it does.
