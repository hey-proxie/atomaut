The liaison uses its real context window, and is compacted while idle rather than in front of the next message.

What happened (2026-12-17, the owner's MacBook): the liaison runs Sonnet with a 1,000k window, but every persistent seat was compacted past `COMPACT_THRESHOLD_TOKENS` (120k, set for 200k windows). At 125k the board sent `/compact` before a spoken order, and the owner heard nothing for most of a minute.

The acceptance criteria, and the test that proves each:

- A Sonnet seat is kept at 130k and compacted past 500k; another model keeps the 120k threshold: `a Sonnet seat is kept at 130k and compacted past half its 1M window; another model is compacted past 120k` (`src/liaison-seat.test.ts`), through `overThreshold` reading a real transcript.
- The seat keeper sends `/compact` to the liaison's pane once it has been idle for two sweeps and is over its threshold, and says so: `a liaison idle for two sweeps and over half its Sonnet window is compacted then, once, and said ...` (`src/ticket-mode/liaison/seat-compact.test.ts`).
- It sends nothing while the seat works, after one idle sweep, under the threshold, or with no transcript: `a liaison is not compacted while working, before two idle sweeps, or under the threshold for its model`.
- The seat reads its last turn from the newest transcript Claude Code keeps for its folder: `the seat's last turn is read from the newest transcript in its folder ...` (`src/ticket-mode/liaison/seat-transcript.test.ts`). It does not use the order path's reader, so a board that starts no reviewer still loads none of the gate's modules (`src/ticket-mode/serve-ticket-only-host.test.ts`, unchanged).
- Removing the idle compaction fails 2 tests; making the threshold 120k for every model fails 2.

Consumer declaration: none.

Acceptance:
```bash
A11Y_PRIVATE_TMP_BASE=$PWD/.ptmp npx -y pnpm@10.34.5 -s exec rstest run --config scripts/rstest/rstest.config.ts src/liaison-seat.test.ts src/ticket-mode/liaison/seat.test.ts src/ticket-mode/liaison/seat-compact.test.ts src/ticket-mode/liaison/seat-transcript.test.ts src/ticket-mode/serve-ticket-only-host.test.ts
```
