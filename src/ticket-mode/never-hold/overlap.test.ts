/** module: HEY-319 -- a folder of results holds no run, on the a11ign board's two waits of 2026-12-23 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { heldClaims, overlapHits } from "../board-view/file-holds/overlap-hold.ts";
import { holdsNote, narrowReservationOf } from "../board-view/file-holds/overlap-reserve.ts";
import { waitNote } from "../board-view/pull-status-and-notes/waits-text.ts";
import { holdersOf } from "../idle-fill/detect.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { inRepository, NEVER_HOLD, PULL, results, run } from "./overlap.test.support.ts";

/** A11-891, queued and reserving, waiting on a running A11-865 for `src/a.ts`; its plan claims A11-902's folder too, as on the board. */
const A11_891 = { paths: inRepository("src/a.ts", results("a11-865"), results("a11-902")), reservedSince: 100, waitedPaths: inRepository(results("a11-902")) };

for (const [setting, neverHold] of [["on", NEVER_HOLD], ["off", undefined]] as const) {
  test(`HEY-319: A11-902 is not reserved by the queued A11-891 over its own results folder, with the setting ${setting}`, () => {
    const newer = run("A11-902", { paths: inRepository(results("a11-902")), queuedAt: 2, neverHold });
    const entries = [run("A11-891", { ...A11_891, neverHold }), newer];
    assert.equal(waitNote(newer, entries), null);
  });

  test(`HEY-319: A11-891 does not wait on the running A11-865 over A11-865's results folder, with the setting ${setting}`, () => {
    const holder = run("A11-865", { phase: "running", paths: inRepository(results("a11-865")), neverHold });
    const waiting = run("A11-891", { paths: inRepository("src/b.ts", results("a11-865")), neverHold });
    assert.equal(waitNote(waiting, [holder, waiting]), null);
  });
}

test("HEY-319: with the setting on, a claim on a source folder still holds", () => {
  const holder = run("A11-1", { phase: "running", paths: inRepository("src/shell/"), neverHold: NEVER_HOLD });
  const waiting = run("A11-2", { paths: inRepository("src/shell/App.tsx"), neverHold: NEVER_HOLD });
  assert.equal(waitNote(waiting, [holder, waiting]), "Waits on A11-1: both touch src/shell/App.tsx; a folder claim, not a shared file: narrow A11-1's `src/shell/` in its plan; still held: it is at work");
});

test("HEY-319: a planner is shown no path under a never-hold folder or in another ticket's", () => {
  const holder = run("A11-1", { phase: "running", paths: inRepository(results("a11-1"), "src/results/a11-865-rerun/", "src/a.ts"), neverHold: NEVER_HOLD });
  assert.deepEqual(heldClaims([holder], []), [{ key: "A11-1", state: "running", paths: inRepository("src/a.ts") }]);
});

test("HEY-319: the idle fill's reservation of a whole claim is its files, never a folder", () => {
  const reservation = narrowReservationOf(run("A11-1", { paths: inRepository("src/", "lib/a.ts"), reservedSince: 100, waitedUnnamed: true }));
  assert.deepEqual(reservation, inRepository("lib/a.ts"));
});

test("HEY-319: the idle fill holds a reserving run's pull request file in another ticket's folder, which is a real change", () => {
  const file = `${results("a11-865")}a.json`;
  const reserving = run("A11-1", { reservedSince: 100, waitedUnnamed: true, pullStates: { [PULL]: "open" }, pullFiles: { [PULL]: [file] }, outcome: { kind: "ready-pr", prs: [{ repo: "a11ign", url: PULL }] } });
  const holders = holdersOf({ entries: [reserving] } as unknown as Queue);
  const hitPaths = inRepository(file);
  assert.equal(overlapHits(run("A11-865", { paths: hitPaths }), holders).length, 1);
});

test("HEY-319: a reserving run that also claims a folder names the files it reserves, and not all it touches", () => {
  const note = holdsNote(run("A11-1", { paths: inRepository("src/", "lib/a.ts"), reservedSince: 0, waitedUnnamed: true }));
  assert.equal(note, "Holds a reservation since 00:00 UTC on lib/a.ts: newer runs that touch it wait");
});
