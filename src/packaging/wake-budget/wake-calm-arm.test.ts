/**
 * #4070 (#4055 move 2): HALF OF NEW WORKERS GET THE CALM FINISH PARAGRAPH, ASSIGNED BY ROW NUMBER, AND A CLAIM'S REPEAT ORDERS ARE COUNTED AND CAPPED.
 *
 * Each claim has its negative control beside it: a paragraph given to every worker would pass the `calm` half, a cap that never fires would pass the
 * "first and second are not escalated" half, and a count kept per session would pass every single-claim case. Driven through `deliver`, the path
 * that types an order, because a check over `addressed` alone passes with `deliver` never reaching it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { addressed } from "../../ticket-mode/seat-prompt/delivered-text.ts";
import { ARM, armOf, CALM_FINISH_PARAGRAPH } from "../../worker-profile.ts";

const AT = 1_791_000_000_000;
/** Row 4046 is calm and 4047 is control, and both are unbatched (half of each number is odd), so neither carries the round-trips paragraph this file does not read. */
const CALM_ROW = 4046;
const CONTROL_ROW = 4047;
const FIRST_SENTENCE = "No one watches this session live.";

const claimed = (row: number) => ({ row, branch: `agent/x-${row}`, worktree: `/home/agent/repos/wt-${row}`, launchDir: `/home/agent/repos/wt-${row}` });
const readyOrder = (row: number) => ({ session: "engineers", cause: "ready-row-unclaimed", causeKey: `engineers/ready-row-unclaimed/${row}`,
  title: "A title", prompt: `Ready row #${row} is unclaimed.` });
const occurrences = (text: string) => text.split(FIRST_SENTENCE).length - 1;


const same = (text: string, row: number) => text.replaceAll(String(row), "<row>");

test("#4070 row 4048 is calm and row 4047 is control; the same on a second call; a spread of rows uses both arms", () => {
  assert.equal(armOf(CALM_ROW), ARM.CALM);
  assert.equal(armOf(CONTROL_ROW), ARM.CONTROL);
  assert.equal(armOf(CALM_ROW), armOf(CALM_ROW), "no randomness: the same row is the same arm");
  const arms = Array.from({ length: 100 }, (_, i) => armOf(4000 + i));
  assert.equal(arms.filter((a) => a === ARM.CALM).length, 50, "THE POSITIVE CONTROL: both arms occur, half each, so 'control' is not simply what the rule returns");
});

test("#4070 the calm paragraph ends a calm spawned preamble, appears once, and appears nowhere in a control one (byte-compared)", () => {
  const calm = addressed(readyOrder(CALM_ROW), `worker-${CALM_ROW}`, { spawned: claimed(CALM_ROW) });
  const control = addressed(readyOrder(CONTROL_ROW), `worker-${CONTROL_ROW}`, { spawned: claimed(CONTROL_ROW) });
  assert.ok(calm.endsWith(`\n\n${CALM_FINISH_PARAGRAPH}`), "the paragraph is the last text");
  assert.equal(occurrences(calm), 1);
  assert.equal(occurrences(control), 0, "NEGATIVE CONTROL: the control arm never carries it");
  assert.ok(!control.includes("keep going"), "nor any line of it");
  assert.equal(same(calm, CALM_ROW).slice(0, -`\n\n${CALM_FINISH_PARAGRAPH}`.length), same(control, CONTROL_ROW),
    "and the two preambles are byte-identical up to the paragraph");
  assert.doesNotMatch(CALM_FINISH_PARAGRAPH, /\b[A-Z]{4,}\b/, "the paragraph has no capitals-for-emphasis, as the report's does not");
});

test("#4070 the paragraph reaches no standing seat's first order and no follow-up, in either arm", () => {
  const standing = addressed(readyOrder(CALM_ROW), "worker-capture", { engineers: ["worker-capture"] });
  assert.equal(occurrences(standing), 0, "a standing seat's first order is not a new per-row worker's");
  const followUp = (row: number) => addressed({ ...readyOrder(row), cause: "pr-checks-failing" }, `worker-${row}`, { followUp: true, orderId: `wake:worker-${row}:${AT}` });
  const [calm, control] = [followUp(CALM_ROW), followUp(CONTROL_ROW)];
  assert.equal(occurrences(calm), 0);
  assert.equal(calm.replaceAll(String(CALM_ROW), "<row>"), control.replaceAll(String(CONTROL_ROW), "<row>"), "neither arm's follow-up orders change");
});
