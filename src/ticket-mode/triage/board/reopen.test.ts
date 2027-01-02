/**
 * HEY-675: a note triage closed can be opened again for 30 days, and triage never closes it a second time.
 */
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { saveMarks, withDismissed } from "../../board-filing/held/marks.ts";
import { reopenRoute } from "../../board-filing/route/reopen.ts";
import { MERGED_PULL } from "../triage.test.support.ts";
import { acting, HOUR, noted } from "./act.test.support.ts";
import type { Acted, Reopened } from "./act.test.types.ts";

const FIXED = noted(1, "The retry loop never ends", { verdict: "fixed", proof: { pull: MERGED_PULL } });

/** A board whose one note triage has closed. */
async function closed(): Promise<Acted> {
  const over = acting({ notes: [FIXED] });
  await over.sweep();
  return over;
}

/** What the route answers a request, on `board` at the time of `clock`, to open the closed note, or what `body` names. */
async function reopened({ board, clock }: Acted, body?: Readonly<Record<string, unknown>>): Promise<Reopened> {
  const request = { method: "POST", path: "/api/filings/reopen", body: body ?? { id: FIXED.id, confirm: true } };
  return await reopenRoute({ stateDir: board.stateDir, now: () => clock.now }, request) as Reopened;
}

test("a note opened again within 30 days is held again, and triage does not close it a second time", async () => {
  const over = await closed();
  over.clock.now += 30 * 24 * HOUR;
  const [status, { sentence = "" }] = await reopened(over, { id: FIXED.id.slice(0, 20), confirm: true });
  assert.deepEqual([status, over.board.listed()], [200, [FIXED.id]]);
  assert.match(sentence, /is open again/);
  await over.sweep();
  over.board.found("A11-5", { title: "The export forgets a column", description: "It does.", existing: null, escalation: null });
  await over.sweep();
  assert.ok(over.board.listed().includes(FIXED.id));
  assert.deepEqual(over.board.marks().dismissed[FIXED.id], undefined);
});

test("after 30 days, without confirm or for a note triage did not close, nothing is opened", async () => {
  const over = await closed();
  const [unconfirmed] = await reopened(over, { id: FIXED.id });
  const [unknown] = await reopened(over, { id: "found:A11-9:nothing", confirm: true });
  assert.deepEqual([unconfirmed, unknown], [400, 404]);
  over.clock.now += 30 * 24 * HOUR + 1;
  assert.deepEqual(await reopened(over), [409, { error: "triage closed it more than 30 days ago" }]);
  assert.deepEqual(over.board.listed(), []);
});

test("a person's own dismissal is refused", async () => {
  const over = await closed();
  saveMarks(over.board.stateDir, withDismissed(over.board.marks(), [FIXED.id], { at: over.clock.now, reason: "I do not want it" }));
  const [status, { error = "" }] = await reopened(over);
  assert.deepEqual([status, over.board.listed()], [409, []]);
  assert.match(error, /was dismissed by a person/);
});

test("with the run's files gone, the answer gives the stored text and the call that files it", async () => {
  const over = await closed();
  rmSync(join(over.board.stateDir, "tickets", "A11-1"), { recursive: true });
  const [status, { sentence = "" }] = await reopened(over);
  assert.equal(status, 200);
  assert.match(sentence, /File it with file_ticket\(title, description, confirm: true\)[\s\S]*end of The retry loop never ends/);
});
