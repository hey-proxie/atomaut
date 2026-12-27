/**
 * The orders are built by the gate's own functions from fixtures and are never copied, so a change to their text is seen here.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { addressed } from "../../wake/fyi-queue.ts";
import { engineerBrief } from "../../wake/session-endings.ts";
import { engineerBriefAbsolute } from "../../wake/pull-request-spawn-orders.ts";
import { sessionOf } from "../../accounts/token-audit.ts";
import { CALM_FINISH_PARAGRAPH } from "../../worker-profile.ts";
import { idleNudgePrompt, WAIT_FIELDS } from "../../claims/idle-claimant.ts";
import type { SpawnedOrderOptions } from "./wake-order-shape.test.types.ts";

const bytes = (text: string) => Buffer.byteLength(text);
/**
 * The five field spellings and the header leave no room under 500 bytes, and the shortest text that keeps them measured 695 bytes. The bound is that measurement, not the row's starting value.
 */
const NUDGE_BOUND = 700;
const ISO_DATE = /\b20\d\d-\d\d-\d\d\b/;
const THREE_PARAGRAPHS = ["Work autonomously", "ENDING YOUR TURN WITH A QUESTION", "IF IT IS GENUINELY NOT YOURS"];
const followUp = (text: string) => addressed({ session: "worker-3390", prompt: text }, "worker-3390", { followUp: true });

const NUDGE = followUp(idleNudgePrompt({ row: 3390, branch: "agent/an-order-to-a-3444", idleMinutes: 50, releaseMinutes: 120, canRelease: true }));

const QUOTED_INCIDENTS = ["#1908's last blocker closed", "twelve sessions waited correctly"];
const STILL_STAND = "first order and its brief still stand";

test("#3444 (1) the claim-stalled nudge is within the bound, still names every field a wait can be put in, and carries no incident", () => {
  const spellings = Object.values(WAIT_FIELDS).filter((f) => f.on === "row").map((f) => f.spelling);
  assert.ok(spellings.length >= 5, "the list is the substance, and it is not empty");
  for (const spelling of spellings) assert.ok(NUDGE.includes(spelling), `the nudge still spells ${spelling}`);
  assert.ok(bytes(NUDGE) <= NUDGE_BOUND, `${bytes(NUDGE)} bytes (was 1,144)`);
  assert.doesNotMatch(NUDGE, ISO_DATE);
  for (const gone of [...QUOTED_INCIDENTS, STILL_STAND]) assert.ok(!NUDGE.includes(gone), gone);
});

test("#3444 (1) CONTROL: the bound and the scan can fail -- the text this row replaced is over the one and inside the other", () => {
  const before = ("#3390 IS YOURS AND IS NO LONGER BLOCKED. That is why this exists: on 2026-09-22 #1908's last blocker closed at 21:26:02Z, the next tick said "
    + "nothing to `worker-capture`, and six rows sat behind it until a label meant for something else was applied by hand. ").repeat(4);
  assert.ok(bytes(followUp(before)) > NUDGE_BOUND, "over even the looser of the two bounds");
  assert.match(before, ISO_DATE);
});

const SPAWNED = { row: 3390, worktree: "/home/agent/repos/wt-3390", branch: "agent/an-order-to-a-3390", launchDir: "/home/agent/repos/wt-3390" };
const spawnedOrder = ({ label = "worker-3390", extra = {} }: SpawnedOrderOptions = {}) =>
  addressed({ session: "engineer", title: "An order to a live instance", prompt: "x" }, label, { spawned: SPAWNED, ...extra });
/**
 * The bound is on the preamble without its calm-arm paragraph, which is taken off before the length is read, so a preamble that grew elsewhere still breaks it. The paragraph's own shape is pinned in `wake-calm-arm.test.ts`.
 */
const MEASURED_SPAWNED_BYTES = 660;

/**
 * Rewrites the engineer brief's absolute path to its repository path. A spawned order carries the absolute path, whose length is the machine's, so a byte bound read over it would measure the machine and not the text.
 *
 * @param order the spawned order text, with the brief named by its absolute path
 */
function withRepositoryBriefPath(order: string): string {
  assert.ok(order.includes(engineerBriefAbsolute()), "the order names the brief by the absolute path that is replaced");
  return order.replace(engineerBriefAbsolute(), () => engineerBrief());
}

test("#3444 (2) a spawned engineer's first order is its identity, row, worktree, branch and the brief -- and none of the three paragraphs", () => {
  const text = spawnedOrder();
  for (const must of ["You are `worker-3390`", "--session=worker-3390", "Row #3390: An order to a live instance", SPAWNED.worktree, SPAWNED.branch, engineerBrief()]) {
    assert.ok(text.includes(must), `carries ${must}`);
  }
  for (const paragraph of THREE_PARAGRAPHS) assert.ok(!text.includes(paragraph), `does not repeat: ${paragraph}`);
  const portable = withRepositoryBriefPath(text);
  const calmTail = text.endsWith(CALM_FINISH_PARAGRAPH) ? bytes(`\n\n${CALM_FINISH_PARAGRAPH}`) : 0;
  assert.ok(bytes(portable) - calmTail <= MEASURED_SPAWNED_BYTES, `${bytes(portable) - calmTail} bytes without the calm paragraph (was 1,714)`);
});

test("#3444 (2) the brief is told to a spawned label the roster does not know, because the paragraphs are no longer there to cover for it", () => {
  const text = spawnedOrder({ label: "worker-77", extra: { engineers: [], families: [] } });
  assert.ok(text.includes(engineerBrief()), "a window that does not hold the brief is told where it is");
  assert.equal(sessionOf(text), "worker-77");
});

test("#3444 (2) CONTROL: a standing seat's first order DOES carry the three paragraphs, so their absence above is the spawn's and not the scan's", () => {
  const text = addressed({ session: "worker-tooling", prompt: "x" }, "worker-tooling");
  for (const paragraph of THREE_PARAGRAPHS) assert.ok(text.includes(paragraph), paragraph);
});

/**
 * The golden was captured from `addressed` before the change, so the test compares text and does not assume it is unchanged.
 * It holds one dated sentence that the change removes, so the comparison is against the golden with that sentence cut and nothing else.
 */
const GOLDEN = {
  standing: "You are `worker-tooling`, an org session in this repository. Use that name wherever a command asks which session you are (`--session=worker-tooling`).\n\nORDER TEXT.\n\nWork autonomously to the end: nobody is at this terminal to answer you. If something genuinely blocks you, say so on the row and message `product-manager` -- never stop and wait on a human. If you cannot claim the row (already taken, or the claim refuses), that is an answer: report it and stop, rather than working outside a claim.\n\nENDING YOUR TURN WITH A QUESTION IS THE SAME AS STOPPING. Nobody reads this terminal, so \"want me to file it?\" and not filing it are the same outcome -- except the first also looks like progress. IF THE ACTION IS IN YOUR LANE, TAKE IT AND REPORT WHAT YOU DID. Measured 2026-09-21: `product-manager` ended two consecutive turns this way, the second holding a COMPLETE, EVIDENCED ROW DRAFT (two incidents, commit hashes, timestamps) and asking permission to file it -- when filing is the first line of its own brief. The row did not get filed.\nIF IT IS GENUINELY NOT YOURS, that is not a question either: say what you would do, name who owns it, and route it -- `answer:<session>` on the row for a ruling, or the row itself for work. Then end your turn. The gate will bring you back when something changes; waiting is never your job, and polling a pull request for a verdict that has its own cause is a turn spent on a question the tick already answers.",
  ceo: "You are `ceo`, an org session in this repository. Use that name wherever a command asks which session you are (`--session=ceo`).\n\nORDER TEXT.\n\nWork autonomously to the end: nobody is at this terminal to answer you. If something genuinely blocks you, say so on the row and message `the chairman on the row itself -- no session can message them` -- never stop and wait on a human. If you cannot claim the row (already taken, or the claim refuses), that is an answer: report it and stop, rather than working outside a claim.\n\nENDING YOUR TURN WITH A QUESTION IS THE SAME AS STOPPING. Nobody reads this terminal, so \"want me to file it?\" and not filing it are the same outcome -- except the first also looks like progress. IF THE ACTION IS IN YOUR LANE, TAKE IT AND REPORT WHAT YOU DID. Measured 2026-09-21: `product-manager` ended two consecutive turns this way, the second holding a COMPLETE, EVIDENCED ROW DRAFT (two incidents, commit hashes, timestamps) and asking permission to file it -- when filing is the first line of its own brief. The row did not get filed.\nIF IT IS GENUINELY NOT YOURS, that is not a question either: say what you would do, name who owns it, and route it -- `answer:<session>` on the row for a ruling, or the row itself for work. Then end your turn. The gate will bring you back when something changes; waiting is never your job, and polling a pull request for a verdict that has its own cause is a turn spent on a question the tick already answers.",
  reviewer: "You are `reviewer-9`, an org session in this repository. Use that name wherever a command asks which session you are (`--session=reviewer-9`).\n\nORDER TEXT.\n\nWork autonomously to the end: nobody is at this terminal to answer you. If something genuinely blocks you, say so on the row and message `product-manager` -- never stop and wait on a human. You claim no row, and the author's claim on it is not a blocker: review the pull request.\n\nENDING YOUR TURN WITH A QUESTION IS THE SAME AS STOPPING. Nobody reads this terminal, so \"want me to file it?\" and not filing it are the same outcome -- except the first also looks like progress. IF THE ACTION IS IN YOUR LANE, TAKE IT AND REPORT WHAT YOU DID. Measured 2026-09-21: `product-manager` ended two consecutive turns this way, the second holding a COMPLETE, EVIDENCED ROW DRAFT (two incidents, commit hashes, timestamps) and asking permission to file it -- when filing is the first line of its own brief. The row did not get filed.\nIF IT IS GENUINELY NOT YOURS, that is not a question either: say what you would do, name who owns it, and route it -- `answer:<session>` on the row for a ruling, or the row itself for work. Then end your turn. The gate will bring you back when something changes; waiting is never your job, and polling a pull request for a verdict that has its own cause is a turn spent on a question the tick already answers.",
};
const DATED_INCIDENT = " Measured 2026-09-21: `product-manager` ended two consecutive turns this way, the second holding a COMPLETE, EVIDENCED ROW DRAFT "
  + "(two incidents, commit hashes, timestamps) and asking permission to file it -- when filing is the first line of its own brief. The row did not get filed.";

function assertCutGolden(now: Record<keyof typeof GOLDEN, string>, key: keyof typeof GOLDEN) {
  assert.ok(GOLDEN[key].includes(DATED_INCIDENT), `${key}: the sentence being cut is really in what was captured, so the cut is not vacuous`);
  assert.equal(now[key], GOLDEN[key].replace(DATED_INCIDENT, ""), key);
  assert.doesNotMatch(now[key], ISO_DATE, key);
}

test("#3444 (3) a cleared standing seat's and a reviewer's first order is byte-for-byte the golden, less the one dated sentence", () => {
  const now = {
    standing: addressed({ session: "x", prompt: "ORDER TEXT." }, "worker-tooling"),
    ceo: addressed({ session: "x", prompt: "ORDER TEXT." }, "ceo"),
    reviewer: addressed({ session: "reviewer-9", cause: "draft-awaiting-verdict", prompt: "ORDER TEXT." }, "reviewer-9"),
  };
  for (const key of Object.keys(GOLDEN) as (keyof typeof GOLDEN)[]) {
    assertCutGolden(now, key);
  }
});

test("#3444 (4) a transcript that opens on a follow-up is attributed by `sessionOf`, and one that opens on nothing is not", () => {
  assert.equal(sessionOf(NUDGE), "worker-3390");
  assert.equal(sessionOf("Your blocker #3384 closed; continue #3390."), null, "CONTROL: the shortest honest order, with no name, is NOT attributed");
});
