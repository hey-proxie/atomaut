---
"agent-org": patch
---

A trace turn now names the tool call its `toolMs` timed (`toolCall`: each tool, and up to 3 words of each Bash command), and `node src/trace/check-time.ts` reports how long each run spent in `check:changed`, tests, lint and typecheck. The ingest state moves to version 7, so the next ingest reads every transcript again and fills the field in the stored turns. A reply read by a later ingest run than its tool result now keeps its `toolMs`; before, it was stored as `null`.
