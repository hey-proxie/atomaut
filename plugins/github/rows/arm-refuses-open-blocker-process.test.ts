// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the `gh` here is a stub first on PATH of a spawned sweep; nothing reaches GitHub
/**
 * #3544, AS A REAL PROCESS: THE SWEEP OVER ONE OPEN PULL REQUEST WHOSE CLOSING ROW HAS AN OPEN `blocked-by` EDGE, with a stub `gh` answering from its arguments.
 *
 * Moved from `src/packaging/arm-refuses-open-blocker.test.ts` (A11-160, step 5). The sweep's DECISIONS are core's and its tests run on the fake code host; what a process shows
 * is that the real program reaches `gh` THROUGH THE GITHUB PLUGIN (it loads the host file's code host by `require`), asks the edges where the row lives and posts or does not post
 * the once-only comment, which only the plugin's own operations and a stub at the process boundary can show. It is the plugin's end-to-end test.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { casesFor, CLEARED_3422, EDGES_3422, REPO, UNBLOCKED, type Fixture } from "./arm-refuses-open-blocker.test.support.ts";
import { inProcessSweep } from "./sweep-drive.test.support.ts";

const sweep = await inProcessSweep();
const driveSweep = (fixture: Fixture) => sweep(REPO, casesFor(fixture));

function assertSweepArms(name: string, fixture: Parameters<typeof driveSweep>[0]) {
  const out = driveSweep(fixture);
  assert.equal(out.merged, true, `${name}: ${out.said}`);
  assert.doesNotMatch(out.said, /SKIPPED/, name);
}

function assertEdgeListUnreadable(rows: Record<number, unknown | "fail">) {
  const out = driveSweep({ rows });
  assert.equal(out.merged, false, out.said);
  assert.match(out.said, /SWEEP: #3507 SKIPPED -- could not read closing row #3422's blocked-by edges/);
  assert.equal(out.status, 1, "the sweep's existing `could not arm` code: inconclusive, never fine");
}

test("#3544 (6) sweep, as a process: a tick that finds its marker already on the PR posts nothing more", () => {
  const out = driveSweep({ rows: { 3422: EDGES_3422 }, existingComment: "<!-- arm-refused: open-blocker 3509 -->\nNot armed" });
  assert.equal(out.merged, false, out.said);
  assert.equal(out.commented.length, 0, out.said);
});

test("#3544 (2) sweep CONTROLS, as a process: the blocker CLOSED, no edges, and `Closes: none` are all ARMED (the merge call is made)", () => {
  const controls: Record<string, Parameters<typeof driveSweep>[0]> = {
    "the blocker closed": { rows: { 3422: CLEARED_3422 } },
    "no edges": { rows: { 3422: UNBLOCKED } },
    "Closes: none": { rows: {}, body: "Closes: none — docs only" },
    "an empty body": { rows: {}, body: "" },
  };
  for (const [name, fixture] of Object.entries(controls)) assertSweepArms(name, fixture);
});

test("#3544 (3) sweep, as a process: an unreadable edge list arms nothing and is reported as a lookup that failed", () => {
  for (const rows of [{ 3422: "fail" as const }, { 3422: { labels: [] } }]) assertEdgeListUnreadable(rows);
});

test("#3544 (4) sweep, as a process: the second of two closing rows is the one named", () => {
  const out = driveSweep({ body: "Closes #3400\nCloses #3422", rows: { 3400: UNBLOCKED, 3422: EDGES_3422 } });
  assert.equal(out.merged, false, out.said);
  assert.match(out.said, /closing row #3422 is blocked by open #3509/);
});

test("an arm that cannot be read back is reported as claimed and not confirmed, never as ARMED, and the sweep exits 1", () => {
  const out = driveSweep({ rows: { 3422: UNBLOCKED } });
  assert.equal(out.merged, true, out.said);
  assert.match(out.said, /SWEEP: #3507 ARM CLAIMED BUT NOT CONFIRMED/);
  assert.doesNotMatch(out.said, /SWEEP: #3507 ARMED --/);
  assert.equal(out.status, 1, out.said);
});

test("a row blocked by an open one gets exactly one comment from the sweep, which exits 0", () => {
  const out = driveSweep({ rows: { 3422: EDGES_3422 } });
  assert.equal(out.merged, false, out.said);
  assert.match(out.said, /SWEEP: #3507 SKIPPED -- closing row #3422 is blocked by open #3509/);
  assert.equal(out.commented.length, 1, out.said);
  assert.equal(out.status, 0, out.said);
});
