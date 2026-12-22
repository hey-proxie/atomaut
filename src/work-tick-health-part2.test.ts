/**
 * Split out of `src/work-tick-health.test.ts` (part 2) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { forgetActivation } from "./plugins/active.ts";
import { tickHealthFooter } from "./trace/trace.ts";
import { TICK_KILLED, TICK_RECORD_ROW_TITLE, tickRecordRowBody } from "./work-tick-health.ts";

import { HEALTH_NOW, costLine, inDir, ledgerLine } from "./work-tick-health.test.support.ts";

afterEach(() => forgetActivation());

test("agent-org#1208: the weekly report prints the same two figures from the same files, and says so when the cost file is unreadable", () => inDir((dir) => {
  writeFileSync(join(dir, "tick-cost.jsonl"), [60, 250].map((s, i) => JSON.stringify({ ...costLine(s), at: HEALTH_NOW - (i + 1) * 60_000 })).join("\n"));
  writeFileSync(join(dir, "wake-ledger"), `${ledgerLine(60_000, `${TICK_KILLED}-1`)}\n`);
  const [line] = tickHealthFooter(dir, HEALTH_NOW);
  assert.match(line, /^TICK HEALTH \(last 24 h, the record's own cost file\): tick wall over 2 ticks in 24 h: p50 60\.0 s, p95 250\.0 s .*tick-overran wakes per day: slow 0, killed 1$/);
  assert.match(tickHealthFooter(join(dir, "absent"), HEALTH_NOW)[0], /^TICK HEALTH: not read: .*tick-cost\.jsonl could not be read$/);
}));

test("agent-org#1208: the standing row's body names the declaration key and its title says what it is (the create itself is the code host's: plugins/github/rows/writes.test.ts)", () => {
  assert.match(tickRecordRowBody(), /units\.tickRecordIssue/);
  assert.match(TICK_RECORD_ROW_TITLE, /^Tick record/);
});
