---
"agent-org": patch
---

internal: the publish protocol (`publishBriefText` and `publishResult`) moves into `src/ticket-mode/publish-protocol.ts`, so a publisher plugin's helpers no longer import all of `worker-files.ts` and `pool-outcome.ts`; no behaviour change.
