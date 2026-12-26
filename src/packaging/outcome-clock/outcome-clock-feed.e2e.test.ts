// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the gate runs as a process with a scratch HOME, and every program it starts is answered inside it; nothing here reaches the real one
/** The wiring from the gate's claimed-rows read to its overdue order, run on the real entry. `outcome-clock-feed.test.ts` runs the same steps in process. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { connectionOf } from "../row-state/rows-by-label-fixtures.ts";
import { standInRecordedProject } from "./outcome-clock-project.test.support.ts";
import { runGate } from "./outcome-clock-gate.test.support.ts";
import type { AnsweredGateReads, GateRun, Row } from "./outcome-clock-feed.types.ts";
import type { FakeRow } from "../row-state/rows-by-label-fixtures.types.ts";

standInRecordedProject("outcome-clock-feed-project-");

const { SIGNALS } = await import("../../org-health/thresholds.ts");
const { claimRecordComment } = await import("../../row-claim.ts");

const MINUTE_MS = 60_000;
/** Two minutes past the bound of 135, written out for the reason outcome-clock.test.ts gives, so a gate that takes a few seconds to run cannot move it across. */
const OVER_ROW_BOUND_MS = 137 * MINUTE_MS;
const iso = (ms: number) => new Date(ms).toISOString();
const label = (...names: string[]) => names.map((name) => ({ name }));
const BOT = { login: "a11ign-ai-workers" };

/**
 * A claim record of worker-3465 as the REAL writer words it, so the reader is tested against the writer and not a copy of it.
 * @param at when the claim was made, in milliseconds since the epoch
 */
const claimComment = (at: number) => ({ body: claimRecordComment({ session: "worker-3465", branch: "agent/x-worker-3465", worktree: "../wt-worker-3465", nothing: null }),
  createdAt: iso(at), author: BOT });
/** The claimed row #3465, whose session label is worker-3465. */
const CLAIMED_ROW: Row = { number: 3465, labels: label("in-progress", "session:worker-3465") };

/**
 * Run the gate against these reads and return what it offered for the clock and what it said on stderr.
 * @param options what the stub `gh` answers
 * @param options.prs the open pull requests
 * @param options.rows the open rows
 * @param options.claimed the claimed rows with their comments
 */
function gate({ prs, rows, claimed }: AnsweredGateReads): GateRun {
  const ran = runGate(temporaryDirectory("outcome-clock-feed-gate-"), { "prs.json": JSON.stringify(prs), "rows.json": JSON.stringify(rows),
    "claimed.json": connectionOf(claimed as FakeRow[]), "none.json": connectionOf([]) });
  return { clock: ran.orders.filter((o) => o.cause === "org-health" && o.subject === SIGNALS.OVERDUE), stderr: ran.stderr };
}

test("A CLAIMED ROW IS CLOCKED WHILE A PR IS TOO: the one order names both, the PR from `pr list` and the row from the claim comment", () => {
  const now = Date.now();
  const pr = { number: 3472, isDraft: false, statusCheckRollup: [], headRefOid: "0123456789abcdef0123456789abcdef01234567", labels: [], reviews: [], comments: [],
    createdAt: iso(now - 3 * 60 * MINUTE_MS), headRefName: "agent/x-1", author: BOT };
  const { clock, stderr } = gate({ prs: [pr], rows: [CLAIMED_ROW], claimed: [{ number: 3465, comments: [claimComment(now - OVER_ROW_BOUND_MS)] }] });
  assert.equal(clock.length, 1, stderr);
  assert.match(clock[0].prompt, /#3472 \(PR, /);
  assert.match(clock[0].prompt, /#3465 \(row, claimed, /);
});
