/**
 * HEY-674: `add_decision` with `findings` writes them into one entry of a ticket that exists, and they leave the queue naming it
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { testEach } from "../../../lib/test-each.ts";
import { Watch, watched } from "../../accepted-writes/scope.ts";
import { decisionsOf } from "../../decisions/ticket-decisions.ts";
import { loadMarks, saveMarks, withMerged } from "../held/marks.ts";
import { finding, findingsBoard } from "./findings-board.test.support.ts";

const decisions = (board: ReturnType<typeof twoHeld>): string => present(decisionsOf(board.tracker.ticketOf("A11-9")?.description) ?? "", "the ticket's Decisions");

/** A board that holds two findings of A11-10. */
function twoHeld() {
  const board = findingsBoard();
  const findings = [finding("a timer never fires"), finding("the voice helper macOS build has never completed")];
  return { ...board, findings, ids: board.found("A11-10", ...findings) };
}

test("HEY-674: the findings are written whole into one entry after the person's words, leave the queue naming the ticket, and a live session is still told", async () => {
  const board = twoHeld();
  const [status, answer] = await board.decide("A11-9", { text: "Take these too.", findings: board.ids });
  assert.equal(status, 200, String(answer.error));
  assert.deepEqual(answer.findings, board.ids);
  assert.deepEqual(answer.session, { kind: "none-live" });
  const written = decisions(board);
  assert.equal(written.split("**Decision:**").length, 2, "one entry");
  assert.match(written, /Take these too\./);
  for (const { description } of board.findings) assert.ok(written.includes(description), "a finding's whole text");
  assert.deepEqual(board.listed(), []);
  assert.deepEqual(board.ids.map((id) => board.marks().merged[id]), ["A11-9", "A11-9"]);
});

testEach("HEY-674: a decision that is not recorded leaves the findings held", [
  { name: "the ticket does not exist", key: "A11-404", text: "Take these.", status: 404, said: /the findings stay held$/ },
  { name: "text is left out", key: "A11-9", text: "", status: 400, said: /nothing was filed or recorded, and the findings stay held$/ },
  { name: "the entry would be over the limit", key: "A11-9", text: "x".repeat(4000), status: 400, said: /name fewer|at most 4000/, long: true },
], async ({ key, text, status, said, long }) => {
  const board = findingsBoard();
  const ids = long === true ? board.found("A11-10", ...Array.from({ length: 3 }, (_, at) => finding(`defect ${at}`, { description: "y".repeat(19_000) }))) : board.found("A11-10", finding("a timer never fires"));
  const [answered, answer] = await board.decide(key, { text, findings: ids });
  assert.equal(answered, status, String(answer.error));
  assert.match(String(answer.error), said);
  assert.deepEqual(board.marks().merged, {});
  assert.equal(board.listed().length, ids.length);
  const [again] = await board.decide("A11-9", { text: "Take one.", findings: [ids[0]] });
  assert.equal(again, 200, "the refused call let its findings go");
});

test("HEY-674: a repeat of a decision whose first try finished adds nothing and answers it as written", async () => {
  const board = twoHeld();
  await board.decide("A11-9", { text: "Take these.", findings: board.ids });
  const before = decisions(board);
  const [status, answer] = await watched(new Watch(0), () => board.decide("A11-9", { text: "Take these.", findings: board.ids }));
  assert.equal(status, 200, String(answer.error));
  assert.deepEqual([answer.added, answer.findings], [false, board.ids]);
  assert.equal(decisions(board), before);
});

test("HEY-674: a repeat does not call a decision written when only a merge marked its findings", async () => {
  const board = twoHeld();
  saveMarks(board.stateDir, withMerged(loadMarks(board.stateDir), board.ids, "A11-9"));
  const [status, answer] = await watched(new Watch(0), () => board.decide("A11-9", { text: "Take these.", findings: board.ids }));
  assert.equal(status, 404);
  assert.match(String(answer.error), /is merged into A11-9 already/);
});

test("HEY-674: a repeat still takes findings that are not marked, when the ticket already holds the person's words", async () => {
  const board = twoHeld();
  await board.decide("A11-9", { text: "Take these." });
  const [status, answer] = await watched(new Watch(0), () => board.decide("A11-9", { text: "Take these.", findings: board.ids }));
  assert.equal(status, 200, String(answer.error));
  assert.deepEqual(board.ids.map((id) => board.marks().merged[id]), ["A11-9", "A11-9"]);
});
