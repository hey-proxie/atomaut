// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the queue and the board's words, in memory; nothing is read or spawned
/** module: HEY-319 -- a folder of results holds no run, on the a11ign board's two waits of 2026-12-23 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { claimOf, heldClaims, holderClaimOf, overlapHits } from "../board-view/overlap-hold.ts";
import { holdsNote, narrowReservationOf } from "../board-view/overlap-reserve.ts";
import { waitNote } from "../board-view/pull-status-and-notes.ts";
import type { ViewEntry } from "../board-view/view-types-and-filters.ts";
import { holdersOf } from "../idle-fill/detect.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";

const PULL = "https://github.com/a11ign/a11ign/pull/1";
const NEVER_HOLD = ["middleware/results/**"];
const inRepository = (...paths: string[]): string[] => paths.map((path) => `a11ign:${path}`);
const results = (key: string): string => `middleware/results/dev-loop/${key}/`;
const run = (key: string, over: Record<string, unknown> = {}): ViewEntry => ({ ticket: { key }, projectRepo: "a11ign", phase: "queued", queuedAt: 1, ...over }) as unknown as ViewEntry;
const NOTHING = { paths: [], repoWide: null };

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
  assert.equal(waitNote(waiting, [holder, waiting]), "Waits on A11-1: both touch src/shell/App.tsx; a folder claim, not a shared file: narrow A11-1's `src/shell/` in its plan");
});

test("HEY-319: a claim wider than a never-hold folder still holds, for the source in it", () => {
  const claim = claimOf(run("A11-1", { paths: inRepository("middleware/"), neverHold: NEVER_HOLD }));
  assert.deepEqual(claim, { paths: inRepository("middleware/"), repoWide: null });
});

test("HEY-319: a plan of only results claims nothing, and not its repository, queued or running", () => {
  const plan = { paths: inRepository(results("a11-1")), neverHold: NEVER_HOLD };
  assert.deepEqual(claimOf(run("A11-1", plan)), NOTHING);
  assert.deepEqual(holderClaimOf(run("A11-1", { ...plan, phase: "running" })), NOTHING);
});

test("HEY-319: a plan that names only another ticket's folder claims nothing, not its Region and not its repository", () => {
  const plan = { paths: inRepository(results("a11-865")), regionPaths: [":src/b.ts"] };
  assert.deepEqual(claimOf(run("A11-1", plan)), NOTHING);
  assert.deepEqual(holderClaimOf(run("A11-1", { ...plan, phase: "running" })), NOTHING);
});

test("HEY-319: what a commit or a pull request really changes in another ticket's folder still counts", () => {
  const file = inRepository(`${results("a11-865")}a.json`);
  const committed = run("A11-1", { phase: "running", paths: inRepository(results("a11-865")), committedFiles: file });
  assert.deepEqual(holderClaimOf(committed).paths, file);
  const pulled = run("A11-1", { phase: "finished", pullStates: { [PULL]: "open" }, pullFiles: { [PULL]: [`${results("a11-865")}a.json`] }, outcome: { kind: "ready-pr", prs: [{ repo: "a11ign", url: PULL }] } });
  assert.deepEqual(holderClaimOf(pulled).paths, file);
});

test("HEY-319: a pull request's files under a never-hold folder hold nothing", () => {
  const holder = run("A11-1", { phase: "finished", neverHold: NEVER_HOLD, pullStates: { [PULL]: "open" }, pullFiles: { [PULL]: ["middleware/results/a.json", "src/a.ts"] },
    outcome: { kind: "ready-pr", prs: [{ repo: "a11ign", url: PULL }] } });
  assert.deepEqual(holderClaimOf(holder).paths, inRepository("src/a.ts"));
});

test("HEY-319: an entry that names a repository leaves another repository's paths counted", () => {
  const neverHold = ["other:middleware/results/**"];
  const resultsPath = results("a11-1");
  const claim = claimOf(run("A11-1", { paths: inRepository(resultsPath), neverHold }));
  assert.deepEqual(claim.paths, inRepository(resultsPath));
  assert.deepEqual(claimOf(run("A11-1", { paths: [`other:${resultsPath}`], neverHold })), NOTHING);
});

test("HEY-319: an entry that is one file leaves out that file alone", () => {
  const bothPaths = inRepository("src/a.ts", "src/a.tsx");
  const claim = claimOf(run("A11-1", { paths: bothPaths, neverHold: ["src/a.ts"] }));
  assert.deepEqual(claim.paths, inRepository("src/a.tsx"));
});

test("HEY-319: a planner is shown no path under a never-hold folder or in another ticket's", () => {
  const holder = run("A11-1", { phase: "running", paths: inRepository(results("a11-1"), "src/results/a11-865-rerun/", "src/a.ts"), neverHold: NEVER_HOLD });
  assert.deepEqual(heldClaims([holder], []), [{ key: "A11-1", state: "running", paths: inRepository("src/a.ts") }]);
});

test("HEY-319: only another ticket of the planned ticket's own team makes a folder another's", () => {
  const paths = inRepository("x/A11-865-rerun/", "x/a11-8651/a11-865/", "x/a11-865/a11-1/", "x/utf-8/", "x/sha-256/", "x/a11-865.ts");
  const held = claimOf(run("A11-865", { paths })).paths;
  assert.deepEqual(held, inRepository("x/A11-865-rerun/", "x/a11-8651/a11-865/", "x/a11-865/a11-1/", "x/utf-8/", "x/sha-256/", "x/a11-865.ts"));
  assert.deepEqual(claimOf(run("A11-86", { paths })).paths, inRepository("x/utf-8/", "x/sha-256/", "x/a11-865.ts"));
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
