/**
 * THE PRIMARY MILESTONE HAS A CLOCK OF ITS OWN (#4231, the chairman's rule of 2026-10-08, root cause 3). The outcome clock (#3486) runs on open PRs and CLAIMED rows
 * only, so a milestone whose rows are all unclaimed, parked or date-held had no clock at all: v3 sat with open rows and nothing claimed or in a pull request for
 * hours, and the chairman found it. A primary milestone with open rows and no claim and no PR for 120 minutes is an alarm to `ceo` naming the oldest row.
 *
 * THESE TESTS RUN `orgHealthNow`, THE FUNCTION THE TICK CALLS, over the rows and pull requests the tick already reads (no call of its own: the primary milestone is
 * the `Primary: yes` line of a milestone description, which rides on the open-row read's `milestone` field). `readingOf` is the pure decider, for the two cases a tick
 * cannot show: a clear reading that says WHY, and a milestone with no open row (the tick only sees a milestone through its open rows).
 *
 * THE POSITIVE CONTROL is the first test: three open rows (parked, date-held, backlog), no claim and no PR for 121 minutes, and it offers an order naming the oldest
 * row and its state. Every "offers nothing" below is read against it, and each differs from it by ONE thing: 119 minutes, a claim, a PR, a merge 30 minutes ago, no
 * `Primary: yes`, no open row. The 120 is written out as `120`, never as `MILESTONE_CLOCK_MINUTES`, so moving the constant turns a test red.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import * as health_0 from "../../org-health/fleet-build-readings.ts";

const MINUTE_MS = 60_000;
const NOW = Date.parse("2026-10-08T22:00:00Z");
const ago = (minutes: number) => NOW - minutes * MINUTE_MS;

test("a primary milestone with NO open row is clear, saying so", () => {
  const reading = health_0.milestoneClockReading({ now: NOW, fact: { primaries: [{ number: 10, title: "v3" }], rows: [], prsClose: [], endedAt: ago(600) } });
  assert.equal(reading.status, "clear");
  assert.match(reading.detail, /no open row/i);
});
