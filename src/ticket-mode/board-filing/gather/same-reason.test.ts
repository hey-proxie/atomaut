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
import { leftoversPath } from "../../sibling-results/file.ts";
import { leftover, saveSibling } from "../../sibling-results/sibling-results.test.support.ts";
import { heldPath, loadHeld } from "../held/held.ts";
import { loadMarks, saveMarks, withDismissed, withReleased } from "../held/marks.ts";
import { wholeTexts } from "../into-ticket/whole-text.ts";
import { syncBoardFiling } from "../sweep.ts";

const NOW = Date.UTC(2027, 0, 2, 8);
const ID = "same-reason:X-9:timing";
const TITLE = "3 places give timing as the reason (X-1): is it one cause?";

async function boardOf(dailyCap = 10) {
  const stateDirectory = temporaryDirectory("same-reason-");
  const tracker = createFakeTracker([]);
  tracker.setFiling({ teams: ["X"], labels: { X: ["Ticket mode"] } });
  const settings = { stateDir: stateDirectory, filing: { afterHours: 6, dailyCap }, clones: {} };
  let now = NOW;
  const context = { deps: {}, source: tracker, codeHost: {}, store: { get: () => ({ entries: [] }) }, settings, now: () => now } as unknown as PoolContext;
  const said: string[] = [];
  const sibling = (ticket: string, at: number, places: readonly string[]) => saveSibling(stateDirectory, { ticket, parent: "X-9", at, leftovers: places.map((place) => leftover(ticket, place)) });
  await sibling("X-1", 5, ["a", "b", "c"]);
  return {
    stateDir: stateDirectory, said, sibling,
    pass: () => syncBoardFiling(context, (line) => { said.push(line); }),
    later: (days: number) => { now += days * 24 * 60 * 60 * 1000; },
    release: () => { saveMarks(stateDirectory, withReleased(loadMarks(stateDirectory), ID, now)); },
    dismiss: () => { saveMarks(stateDirectory, withDismissed(loadMarks(stateDirectory), [ID], { at: now, reason: "no" })); },
    filed: (at = 1) => tracker.ticketOf(`FAKE-${at}`),
    held: () => loadHeld(stateDirectory).map(({ id, why, title, tickets, since }) => ({ id, why, title, tickets, since })),
    signals: () => loadSignals(stateDirectory).filter(({ kind }) => kind === "filing-held").map(({ reason }) => reason),
  };
}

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
