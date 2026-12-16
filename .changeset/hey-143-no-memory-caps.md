---
"agent-org": patch
---

The fixed memory caps are gone (HEY-143, step 3 of 3). A run's scope and `agent-org-runs.slice` have no `MemoryMax` or `MemorySwapMax`, a scope or slice an earlier release capped is lifted without a restart, and every run's brief says to size heavy commands from `agent-org budget` and start them under `agent-org budget run`. A service's page cache no longer counts as memory it holds, and swap that stays occupied after a spike no longer makes the host busy, which left a frozen run frozen. On a host installed earlier the slice's cap is lifted by the update after the one that installs this release.
