/** HEY-324: a ticket's decision that no more of a kind is wanted is read before its findings are filed. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { filingsRoute, type FilingsView } from "../route.ts";
import { loadMarks, saveMarks, withReleased } from "../marks.ts";
import { chainBoard, NO_MORE_DECISION, LAST_TWO } from "./chain.test.support.ts";
import { decliningSentence } from "./declined.ts";

const SENTENCE = "No further ticket is wanted for contrived inputs of blankComments that no real source file holds: the two inputs named under 'Found on the path' are accepted as they are.";
const OTHER = { title: "the doctor misses a full disk", description: "`src/doctor/disk.ts` says nothing." };

/** A board whose HEY-257 carries `decision`, and the pass that files its run's findings. */
function decided(decision: string) {
  const made = chainBoard();
  made.tracker.seed({ ...made.tracker.ticketOf("HEY-257")!, description: `The ticket.\n\n${decision}` });
  return made;
}

const dismissed = (made: ReturnType<typeof chainBoard>) => (filingsRoute({ stateDir: made.stateDir, now: made.now }, { method: "GET", path: "/api/filings", query: new URLSearchParams("state=dismissed") })![1] as FilingsView).groups;

test("HEY-324: HEY-309's Decisions, word for word, drop both of its finds with the sentence as the reason, and a finding of another kind is filed", async () => {
  const made = decided(NO_MORE_DECISION);
  assert.equal((await made.run("HEY-257", [...LAST_TWO, OTHER])).length, 1);
  assert.deepEqual(dismissed(made).map(({ reason }) => reason), LAST_TWO.map(() => `HEY-257's Decisions want no more of this kind: "${SENTENCE}"`));
});

test("HEY-324: a released finding is filed all the same", async () => {
  const made = decided(NO_MORE_DECISION);
  await made.run("HEY-257", [LAST_TWO[0]]);
  saveMarks(made.stateDir, withReleased(loadMarks(made.stateDir), dismissed(made)[0].id, made.now()));
  assert.equal((await made.run("HEY-999", [])).length, 1);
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
