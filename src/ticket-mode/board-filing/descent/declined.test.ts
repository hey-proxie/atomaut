/** HEY-324: a ticket's decision that no more of a kind is wanted is read before its findings are filed. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { loadLedger, saveLedger, withDropped } from "../ledger.ts";
import { filingsRoute } from "../route.ts";
import type { FilingsView } from "../route.types.ts";
import { chainBoard, LAST_TWO, NO_MORE_DECISION } from "./chain.test.support.ts";
import { decliningSentence } from "./declined.ts";

const SENTENCE = "No further ticket is wanted for contrived inputs of blankComments that no real source file holds: the two inputs named under 'Found on the path' are accepted as they are.";
const OTHER = { title: "the doctor misses a full disk", description: "`src/doctor/disk.ts` says nothing." };

/** A board whose HEY-257 carries `decision`, and the pass that files its run's findings. */
function decided(decision: string) {
  const made = chainBoard();
  made.tracker.seed({ ...present(made.tracker.ticketOf("HEY-257"), "the tracker ticket for HEY-257"), description: `The ticket.\n\n${decision}` });
  return made;
}

const dismissed = (made: ReturnType<typeof chainBoard>) => (present(filingsRoute({ stateDir: made.stateDir, now: made.now }, { method: "GET", path: "/api/filings", query: new URLSearchParams("state=dismissed") }), "the answer of the dismissed filings request")[1] as FilingsView).groups;

test("HEY-324: HEY-309's Decisions, word for word, drop both of its finds with the sentence as the reason, and a finding of another kind is filed", async () => {
  const made = decided(NO_MORE_DECISION);
  const filed = await made.run("HEY-257", [...LAST_TWO, OTHER]);
  assert.equal(filed.length, 1);
  assert.deepEqual(dismissed(made).map(({ reason }) => reason), LAST_TWO.map(() => `HEY-257's Decisions want no more of this kind: "${SENTENCE}"`));
});

test("HEY-324: a sentence that names no kind declines every finding, one with no name declines what holds half its words, and no sentence declines nothing", () => {
  const of = (sentence: string) => decliningSentence(`## Decisions\n\n* **Decision:** ${sentence}`, OTHER);
  assert.equal(of("No further tickets."), "* **Decision:** No further tickets.");
  assert.equal(of("No more findings of this kind are wanted.") !== null, true);
  assert.equal(of("No new ticket for a full disk.") !== null, true);
  assert.equal(of("No new ticket for slow startup of pages."), null);
  assert.equal(of("No follow-up ticket about `src/other.ts`."), null);
  assert.equal(of("File the ticket."), null);
  assert.equal(decliningSentence("No further tickets.", OTHER), null, "outside Decisions");
});

test("HEY-324: a sentence that describes behaviour, or one item of the work, declines nothing", () => {
  for (const sentence of ["Fix it in this pull request, no follow-up ticket.", "The sweep files no other ticket while one is open.", "There are no new findings in the report when the run is clean.", "No new tickets are filed while one is open."]) {
    assert.equal(decliningSentence(`## Decisions\n\n* **Decision:** ${sentence}`, OTHER), null, sentence);
  }
  assert.equal(decliningSentence("## Behaviour\n\nNo further ticket is wanted.", OTHER), null, "a Behaviour section");
  assert.notEqual(decliningSentence("## Decisions\n\nWe want no further ticket for a full disk.", OTHER), null);
});

test("HEY-324: a declined finding is released through the route and filed, even once its run has left the board", async () => {
  const made = decided(NO_MORE_DECISION);
  await made.run("HEY-257", [LAST_TWO[0]]);
  made.entries.length = 0;
  const board = { stateDir: made.stateDir, now: made.now };
  const [status] = present(filingsRoute(board, { method: "POST", path: "/api/filings/release", body: { id: dismissed(made)[0].id } }), "the answer to releasing the dismissed filing");
  assert.equal(status, 200);
  const filedLater = await made.run("HEY-999", []);
  assert.equal(filedLater.length, 1);
});

test("HEY-324: a finding dropped for another reason is not released", () => {
  const { stateDir, now } = chainBoard();
  saveLedger(stateDir, withDropped(loadLedger(stateDir), "done", { at: now(), reason: "the step has happened", title: "Publish it", runKey: "HEY-257" }));
  const [status] = present(filingsRoute({ stateDir, now }, { method: "POST", path: "/api/filings/release", body: { id: "done" } }), "the answer to releasing the filing named done");
  assert.equal(status, 404);
});
