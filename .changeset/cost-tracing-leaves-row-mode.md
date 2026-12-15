---
"agent-org": patch
---

internal: the price table, the token split and the Codex reader (cost tracing, ADR 0019 step 3) move from `src/trace/` into `src/ticket-mode/outcomes/`, so ticket mode's outcome records reach no row-mode module; the old paths re-export; no behaviour change.
