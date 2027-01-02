/**
 * HEY-561: hold_pr and release_pr ask the board's routes and word the answer
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { fakeBoard } from "../board/fake-board.test.support.ts";
import type { Routes } from "../board/fake-board.test.support.types.ts";
import { holdTools } from "./hold-tools.ts";

const URL = "https://github.com/a11ign/lab/pull/7";
const HELD = { url: URL, key: "A11-1", reason: "the migration", replaced: false, why: { heading: "## Decisions (Dan, 2026-12-29)" } };
const RELEASED = { url: URL, key: "A11-1", heading: "## Decisions (Dan, 2026-12-29)", stillHeld: null, comment: "posted", arm: "asked", review: "started" };
const ROUTES: Routes = { "POST /api/pulls/hold": HELD, "POST /api/pulls/release": RELEASED };

/** The tool `name`, called with no confirm, refuses what it is `doing` and sends nothing. */
async function refusesUnconfirmed(name: string, doing: string) {
  const answer = await called(name, { pull: "lab#7", why: "w" });
  assert.match(answer.text, new RegExp(`^refused: ${doing} lab#7 needs confirm: true`));
  assert.deepEqual([answer.isError, answer.calls], [true, []]);
}

/** The tool `name` over a fake board with `routes`, called with `toolArguments`: its answer and the calls it sent. */
async function called(name: string, toolArguments: Record<string, unknown>, routes: Routes = ROUTES) {
  const board = fakeBoard(routes);
  const tool = holdTools({ board }).find((each) => each.name === name);
  const answer = await present(tool, name).call(toolArguments);
  return { ...answer, calls: board.calls };
}

test("HEY-561: both tools refuse without confirm: true, sending nothing", async () => {
  await refusesUnconfirmed("hold_pr", "holding");
  await refusesUnconfirmed("release_pr", "releasing");
  const unreasoned = await called("hold_pr", { pull: "lab#7", confirm: true });
  assert.equal(unreasoned.isError, true, "a hold needs why");
});

test("HEY-561: hold_pr says what the pull request waits for, that no review starts, and where why is recorded", async () => {
  const answer = await called("hold_pr", { pull: "lab#7", why: " the migration ", who: "Dan", confirm: true });
  assert.equal(answer.text, `${URL} (A11-1) is held on purpose, waiting for the migration: a draft with hold:board, not reviewed until release_pr. Why is recorded in A11-1's Decisions under "## Decisions (Dan, 2026-12-29)"`);
  assert.deepEqual(answer.calls.map(({ body }) => body), [{ pull: "lab#7", why: "the migration", who: "Dan", confirm: true }]);
  const again = await called("hold_pr", { pull: "lab#7", why: "w", confirm: true }, { "POST /api/pulls/hold": { ...HELD, replaced: true, why: { notRecorded: "the tracker is down" } } });
  assert.match(again.text, /is still held, now waiting for.*NOT recorded in A11-1's Decisions: the tracker is down$/);
});

test("HEY-561: release_pr says what became of the hold, the comment, the arm bot and the review", async () => {
  const answer = await called("release_pr", { pull: "lab#7", confirm: true });
  assert.equal(answer.text, `${URL} (A11-1) is released from its hold on purpose and ready for review; nothing else holds it. Recorded under "## Decisions (Dan, 2026-12-29)". Comment: posted. Arm bot: asked. Review: started`);
  assert.deepEqual(answer.calls.map(({ body }) => body), [{ pull: "lab#7", confirm: true }], "no why is sent when none was given");
  const held = await called("release_pr", { pull: "lab#7", why: "it ran", confirm: true }, { "POST /api/pulls/release": { ...RELEASED, stillHeld: "disarm" } });
  assert.match(held.text, /^Still held: disarm\. /);
  assert.deepEqual(held.calls.map(({ body }) => body), [{ pull: "lab#7", why: "it ran", confirm: true }]);
});

test("HEY-693: release_pr names the hold it ended, and never says released of a pull request that stays held", async () => {
  const ended = ["its hold after 3 removals from the merge queue"];
  const released = await called("release_pr", { pull: "lab#7", why: "mended", confirm: true }, { "POST /api/pulls/release": { ...RELEASED, ended } });
  assert.ok(released.text.startsWith(`${URL} (A11-1) is released from its hold after 3 removals from the merge queue and ready for review; nothing else holds it. `), released.text);
  const held = await called("release_pr", { pull: "lab#7", why: "mended", confirm: true }, { "POST /api/pulls/release": { ...RELEASED, ended, stillHeld: "it carries hold:dan", until: "taking the label off ends" } });
  assert.ok(held.text.startsWith(`Still held: it carries hold:dan, which taking the label off ends. ${URL} (A11-1): its hold after 3 removals from the merge queue ended. `), held.text);
  assert.doesNotMatch(held.text, /released/i);
  const nothing = await called("release_pr", { pull: "lab#7", confirm: true }, { "POST /api/pulls/release": { ...RELEASED, ended: [], stillHeld: "disarm" } });
  assert.match(nothing.text, /^Still held: disarm\. .*: no hold was ended\./);
});
