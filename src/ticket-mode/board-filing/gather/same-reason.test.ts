/**
 * HEY-656: a shared reason is held for the owner, is never filed by a pass with room under the cap, is filed once and unqueued when released, and stays dismissed
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { createFakeTracker } from "../../../plugins/fakes/tracker.ts";
import { loadSignals } from "../../board-signals/store.ts";
import type { PoolContext } from "../../pool/pool-context.ts";
import { leftoversPath, saveLeftovers } from "../../sibling-results/file.ts";
import { leftover, saveSibling } from "../../sibling-results/sibling-results.test.support.ts";
import type { SiblingGiven } from "../../sibling-results/sibling-results.test.types.ts";
import { heldPath, loadHeld } from "../held/held.ts";
import { loadMarks, saveMarks, withDismissed, withMerged, withReleased } from "../held/marks.ts";
import { wholeTexts } from "../into-ticket/whole-text.ts";
import { loadLedger, saveLedger } from "../ledger.ts";
import { QUIET_MS } from "../pass-state.ts";
import { syncBoardFiling } from "../sweep.ts";

const NOW = Date.UTC(2027, 0, 2, 8);
const ID = "same-reason:X-9:timing";
const TITLE = "3 places give timing as the reason (X-1): is it one cause?";

test("HEY-656: a shared reason is held for the owner and never filed by a pass with room under the cap", async () => {
  const board = await boardOf();
  await board.pass();
  board.later(30);
  await board.pass();
  assert.equal(board.filed(), undefined);
  assert.deepEqual(board.held(), [{ id: ID, why: "same-reason", title: TITLE, tickets: ["X-1"], since: 5 }]);
  assert.deepEqual(board.signals(), [`a person decides: several places give the same reason: ${TITLE}`]);
});

test("HEY-656: a released one files one ticket that is not queued, and a later sibling does not bring it back", async () => {
  const board = await boardOf(0);
  await board.pass();
  board.release();
  await board.pass();
  assert.equal(board.filed()?.title, TITLE);
  assert.match(board.filed()?.description ?? "", /- a \(X-1\), open: `The page's own time`/);
  board.later(30);
  await board.sibling("X-2", 9, ["d", "e", "f"]);
  await board.pass();
  assert.equal(board.filed(2), undefined);
  assert.deepEqual(board.held().filter(({ id }) => id !== ID), []);
  assert.equal(board.signals().length, 0);
});

test("HEY-656: a dismissal lasts, whatever a later sibling adds", async () => {
  const board = await boardOf();
  await board.pass();
  board.dismiss();
  board.later(30);
  await board.sibling("X-2", 9, ["d"]);
  await board.pass();
  assert.equal(board.filed(), undefined);
  assert.equal(board.signals().length, 0);
});

test("HEY-656: a file that cannot be read is said, and the rest is still held", async () => {
  const board = await boardOf();
  await board.sibling("X-3", 1, []);
  writeFileSync(leftoversPath(board.stateDir, "X-3"), "not json");
  await board.pass();
  assert.match(board.said.join("\n"), /X-3\/leftovers\.json could not be read/);
  assert.equal(board.held().length, 1);
});

test("HEY-656: the owner can read which places it is about before deciding", async () => {
  const board = await boardOf();
  await board.pass();
  const texts = await wholeTexts({ stateDir: board.stateDir, now: () => NOW }, loadHeld(board.stateDir));
  assert.match(texts.get(ID)?.text ?? "", /- a \(X-1\), open: `The page's own time`/);
});

test("HEY-656: a later sibling updates the held filing and keeps when it was first held", async () => {
  const board = await boardOf();
  await board.pass();
  await board.sibling("X-2", 9, ["d", "e", "f"]);
  await board.pass();
  assert.deepEqual(board.held().map(({ tickets, since }) => [tickets, since]), [[["X-2"], 5]]);
});

test("HEY-656: a long reason is cut in what the owner reads", async () => {
  const board = await boardOf();
  await saveSibling(board.stateDir, { ticket: "X-1", parent: "X-9", at: 6, leftovers: ["a", "b", "c"].map((place) => leftover("X-1", place, `a race ${"x".repeat(1000)}`)) });
  await board.pass();
  const texts = await wholeTexts({ stateDir: board.stateDir, now: () => NOW }, loadHeld(board.stateDir));
  assert.ok((texts.get(ID)?.text ?? "").split("\n").every((line) => line.length < 400));
});

test("HEY-656: held filings whose tickets are not a list of keys are not read as held", async () => {
  const board = await boardOf();
  await board.pass();
  writeFileSync(heldPath(board.stateDir), readFileSync(heldPath(board.stateDir), "utf8").replace(/"tickets": ?\[[^\]]*\]/, '"tickets": 5'));
  assert.throws(() => loadHeld(board.stateDir));
});

const AGAIN = `${ID}:2`;

/** A board whose first question, about the places a, b and c, was passed and dismissed with them. */
async function dismissed() {
  const board = await boardOf();
  await board.pass();
  board.dismiss(ID, ["a", "b", "c"]);
  board.later(1);
  return board;
}

async function boardOf(dailyCap = 10) {
  const stateDirectory = temporaryDirectory("same-reason-");
  const tracker = createFakeTracker([]);
  tracker.setFiling({ teams: ["X"], labels: { X: ["Ticket mode"] } });
  const settings = { stateDir: stateDirectory, filing: { afterHours: 6, dailyCap }, clones: {} };
  let now = NOW;
  const context = { deps: {}, source: tracker, codeHost: {}, store: { get: () => ({ entries: [] }) }, settings, now: () => now } as unknown as PoolContext;
  const said: string[] = [];
  const other = (ticket: string, { at, places, reason, hasNoEnd }: SiblingGiven) => saveSibling(stateDirectory, { ticket, parent: "X-9", at, hasNoEnd, leftovers: places.map((place) => leftover(ticket, place, reason)) });
  const sibling = (ticket: string, at: number, places: readonly string[]) => other(ticket, { at, places });
  await sibling("X-1", 5, ["a", "b", "c"]);
  return {
    stateDir: stateDirectory, said, sibling, other,
    pass: () => syncBoardFiling(context, (line) => { said.push(line); }),
    later: (days: number) => { now += days * 24 * 60 * 60 * 1000; },
    release: () => { saveMarks(stateDirectory, withReleased(loadMarks(stateDirectory), ID, now)); },
    dismiss: (id = ID, places?: readonly string[]) => { saveMarks(stateDirectory, withDismissed(loadMarks(stateDirectory), [id], { at: now, reason: "no", ...(places !== undefined && { places }) })); },
    asked: () => loadHeld(stateDirectory).filter(({ id }) => !Object.hasOwn(loadMarks(stateDirectory).dismissed, id)),
    text: async () => (await wholeTexts({ stateDir: stateDirectory, now: () => now }, loadHeld(stateDirectory))),
    filed: (at = 1) => tracker.ticketOf(`FAKE-${at}`),
    held: () => loadHeld(stateDirectory).map(({ id, why, title, tickets, since }) => ({ id, why, title, tickets, since })),
    signals: () => loadSignals(stateDirectory).filter(({ kind }) => kind === "filing-held").map(({ reason }) => reason),
  };
}

test("HEY-720: the held question keeps the names of the places it counts", async () => {
  const board = await boardOf();
  await board.pass();
  assert.deepEqual(loadHeld(board.stateDir)[0].places, ["a", "b", "c"]);
});

test("HEY-720: after a dismissal two new open places ask nothing", async () => {
  const board = await dismissed();
  await board.sibling("X-2", 9, ["d", "e"]);
  await board.pass();
  assert.deepEqual(board.asked(), []);
});

test("HEY-720: three new open places ask again under a numbered id, about those places only", async () => {
  const board = await dismissed();
  await board.sibling("X-2", 9, ["d", "e", "f"]);
  await board.pass();
  assert.deepEqual(board.asked().map(({ id, title, places }) => [id, title, places]), [[AGAIN, "3 places give timing as the reason (X-2): is it one cause?", ["d", "e", "f"]]]);
  const texts = await board.text();
  const { text } = texts.get(AGAIN) ?? {};
  assert.match(text ?? "", /and that are not listed here: 3\.\n\n- d \(X-2\)/);
  assert.doesNotMatch(text ?? "", /- a \(/);
});

test("HEY-720: a dismissed question says that its places are no longer asked about", async () => {
  const board = await dismissed();
  await board.pass();
  const texts = await board.text();
  const { text, textMissing, repository } = texts.get(ID) ?? {};
  assert.deepEqual([text, textMissing, repository], [null, "its places are no longer asked about", null]);
});

test("HEY-720: a shown place that comes back under an overlapping name or other capitals does not count", async () => {
  const board = await boardOf();
  await board.sibling("X-1", 5, ["18627 links 51, 52", "B.", "c"]);
  await board.pass();
  board.dismiss(ID, ["18627 links 51, 52", "B.", "c"]);
  await board.sibling("X-2", 9, ["18627 links 51", "b", "d", "e"]);
  await board.pass();
  assert.deepEqual(board.asked(), []);
});

test("HEY-720: a place that is explained does not count towards the next question", async () => {
  const board = await dismissed();
  await board.sibling("X-2", 9, ["d", "e"]);
  await board.other("X-3", { at: 10, places: ["f"], reason: "a race of 30 ms" });
  await board.pass();
  assert.deepEqual(board.asked(), []);
});

test("HEY-720: a second dismissal covers both rounds", async () => {
  const board = await dismissed();
  await board.sibling("X-2", 9, ["d", "e", "f"]);
  await board.pass();
  board.dismiss(AGAIN, ["d", "e", "f"]);
  await board.sibling("X-3", 10, ["g", "h"]);
  await board.pass();
  assert.deepEqual(board.asked(), []);
  await board.sibling("X-3", 11, ["g", "h", "i"]);
  await board.pass();
  assert.deepEqual(board.asked().map(({ id, places }) => [id, places]), [[`${ID}:3`, ["g", "h", "i"]]]);
});

test("HEY-720: a dismissal that kept no places covers what was saved by its time, by old tickets too, and nothing saved later", async () => {
  const board = await boardOf();
  await board.other("X-2", { at: 6, places: ["d", "e", "f"], hasNoEnd: true });
  await board.pass();
  board.dismiss();
  await board.sibling("X-3", NOW + 1, ["a", "d", "g"]);
  await board.pass();
  assert.deepEqual(board.asked(), []);
  await board.sibling("X-4", NOW + 2, ["g", "h", "i"]);
  await board.pass();
  assert.deepEqual(board.asked().map(({ places }) => places), [["g", "h", "i"]]);
});

test("HEY-720: a released later round is filed once, with its own places", async () => {
  const board = await dismissed();
  await board.sibling("X-2", 9, ["d", "e", "f"]);
  await board.pass();
  saveMarks(board.stateDir, withReleased(loadMarks(board.stateDir), AGAIN, NOW));
  await board.sibling("X-3", 10, ["g", "h", "i"]);
  await board.pass();
  await board.pass();
  assert.match(board.filed()?.description ?? "", /- g \(X-3\)/);
  assert.doesNotMatch(board.filed()?.description ?? "", /- a \(/);
  assert.equal(board.filed(2), undefined);
});

test("HEY-720: a released round is still filed when its places no longer ask or no longer reach three", async () => {
  const board = await boardOf();
  await board.pass();
  board.release();
  await board.other("X-1", { at: 6, places: ["a", "b", "c"], hasNoEnd: true });
  await board.pass();
  assert.equal(board.filed()?.title, TITLE);
});

test("HEY-720: a released later round is filed with the one open place that is left", async () => {
  const board = await dismissed();
  saveMarks(board.stateDir, withReleased(loadMarks(board.stateDir), AGAIN, NOW));
  await board.sibling("X-2", 9, ["a", "b", "d"]);
  await board.pass();
  assert.match(board.filed()?.description ?? "", /- d \(X-2\)/);
});

test("HEY-720: a merged round asks nothing later, and its text can still be read", async () => {
  const board = await boardOf();
  await board.pass();
  saveMarks(board.stateDir, withMerged(loadMarks(board.stateDir), [ID], "X-5"));
  await board.other("X-1", { at: 6, places: ["a", "b", "c"], hasNoEnd: true });
  await board.pass();
  const texts = await board.text();
  assert.match(texts.get(ID)?.text ?? "", /- a \(X-1\)/);
  assert.equal(board.signals().length, 0);
});

for (const { decision, decide } of [
  { decision: "released", decide: (stateDirectory: string) => { saveMarks(stateDirectory, withReleased(loadMarks(stateDirectory), ID, NOW)); } },
  { decision: "merged into", decide: (stateDirectory: string) => { saveMarks(stateDirectory, withMerged(loadMarks(stateDirectory), ["found:X-5:aa"], ID)); } },
]) {
  test(`HEY-720: a question that was ${decision} keeps its old places when a new sibling adds its own`, async () => {
    const board = await boardOf();
    await board.other("X-1", { at: 5, places: ["a", "b", "c"], hasNoEnd: true });
    decide(board.stateDir);
    await board.sibling("X-2", 9, ["d", "e", "f"]);
    await board.pass();
    const description = board.filed()?.description ?? "";
    assert.deepEqual(["a", "d"].map((place) => description.includes(`- ${place} (`)), [true, true]);
  });
}

test("HEY-720: a released later round that is explained since is still filed", async () => {
  const board = await dismissed();
  await board.sibling("X-2", 9, ["d", "e", "f"]);
  await board.pass();
  saveMarks(board.stateDir, withReleased(loadMarks(board.stateDir), AGAIN, NOW));
  await board.other("X-2", { at: 10, places: ["d", "e", "f"], reason: "a race of 30 ms" });
  await board.pass();
  assert.match(board.filed()?.description ?? "", /- d \(X-2\), explained/);
});

test("HEY-720: a dismissal that kept no places still covers them after their ticket is read again", async () => {
  const board = await boardOf();
  await board.pass();
  board.dismiss();
  const shared = [{ kind: "timing", places: ["a", "b", "c"].map((name) => ({ name, tickets: ["X-1"], reason: "a race", open: true })) }];
  await saveLeftovers(board.stateDir, { v: 1, ticket: "X-1", parent: "X-9", at: NOW + 1, endedAt: NOW, pulls: [], leftovers: [], shared, earlier: { at: 5, shared } });
  await board.pass();
  assert.deepEqual(board.asked(), []);
});

test("HEY-720: a shared reason that waits for another try keeps the places it was shown", async () => {
  const board = await boardOf();
  await board.pass();
  board.release();
  const ledger = { ...loadLedger(board.stateDir), quiet: { [ID]: NOW + 2 * QUIET_MS } };
  saveLedger(board.stateDir, ledger);
  await board.pass();
  assert.deepEqual(loadHeld(board.stateDir).map(({ why, places }) => [why, places]), [["retry", ["a", "b", "c"]]]);
});

for (const { open, asked } of [{ open: ["a", "b"], asked: [] }, { open: ["a", "b", "c"], asked: [["a", "b", "c"]] }]) {
  test(`HEY-720: of places with one reason, ${open.length} open ones beside explained ones ask ${asked.length} question`, async () => {
    const board = await boardOf();
    const explained = ["x", "y", "z"].map((place) => leftover("X-1", place, "a race of 30 ms"));
    await saveSibling(board.stateDir, { ticket: "X-1", parent: "X-9", at: 5, leftovers: [...open.map((place) => leftover("X-1", place)), ...explained] });
    await board.pass();
    assert.deepEqual(loadHeld(board.stateDir).map(({ places }) => places), asked);
  });
}

test("HEY-720: a place that a dismissal was shown under two names is counted once", async () => {
  const board = await boardOf();
  await board.pass();
  board.dismiss(ID, ["a", "A.", "b", "c"]);
  await board.sibling("X-2", 9, ["d", "e", "f"]);
  await board.pass();
  const texts = await board.text();
  assert.match(texts.get(AGAIN)?.text ?? "", /not listed here: 3\./);
});
