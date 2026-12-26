// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- every case is given what it reads, and no GitHub account is what this file tests
import { test } from "node:test";
import assert from "node:assert/strict";
import { claimOf, footprintOf, holderClaimOf, overlapWait } from "../board-view/overlap-hold.ts";
import { waitedFiles } from "../board-view/overlap-reserve.ts";
import { followOverlaps } from "../pool-start/pool-overlap.ts";
import type { Pool } from "./moved.test.support.types.ts";
import { MOVED_TTL_MS, readMoved, takeMovedToRead } from "./read.ts";
import { branchWith, FROM_THE_TOP, land, movedPool, PREDICT, REPO, SPLIT } from "./moved.test.support.ts";

const KEPT = "middleware/runtime/cdp.py";
const PLANS = { "A11-1004": [PREDICT, FROM_THE_TOP, KEPT], "A11-999": [PREDICT] };

/** One pass over `pool`: the read beside it, then the stamp. */
async function pass(pool: Pool) {
  Object.assign(pool.clock, { at: pool.clock.at + MOVED_TTL_MS });
  await readMoved(pool.context, takeMovedToRead(pool.context));
  followOverlaps(pool.context);
}

const waitOf = ({ store, entry }: Pool) => overlapWait(entry("A11-999"), store.get().entries);

test("HEY-444: before #343 merges A11-999 waits on A11-1004, and after it the old name holds neither", async () => {
  const branch = branchWith(PREDICT, FROM_THE_TOP, KEPT);
  const pool = movedPool(branch, PLANS, ["A11-1004"]);
  await pass(pool);
  assert.equal(waitOf(pool)?.key, "A11-1004");
  assert.equal(waitOf(pool)?.path, PREDICT);
  land(branch, SPLIT);
  await pass(pool);
  assert.equal(waitOf(pool), null);
  assert.deepEqual(holderClaimOf(pool.entry("A11-1004")).paths, [`${REPO}:${KEPT}`], "the file that is still there is still held");
  assert.deepEqual(claimOf(pool.entry("A11-999")), { paths: [], repoWide: null }, "a plan whose every path is gone claims nothing, not its repository");
});

test("HEY-444: a queued A11-1004 holding a reservation on the old name holds A11-999 before the merge, and not after it", async () => {
  const branch = branchWith(PREDICT, FROM_THE_TOP);
  const pool = movedPool(branch, PLANS);
  pool.store.set({ ...pool.store.get(), entries: pool.store.get().entries.map((entry) => (entry.ticket.key === "A11-1004" ? { ...entry, reservedSince: 1, waitedPaths: [`${REPO}:${PREDICT}`] } : entry)) });
  await pass(pool);
  assert.deepEqual(waitedFiles(pool.entry("A11-999"), pool.store.get().entries).files, [`${REPO}:${PREDICT}`]);
  land(branch, SPLIT);
  await pass(pool);
  assert.deepEqual(waitedFiles(pool.entry("A11-999"), pool.store.get().entries), { files: [], unnamed: false });
});

test("HEY-444: a finished run with an open pull request holds no one by the old name of its plan", async () => {
  const branch = branchWith(PREDICT);
  const pool = movedPool(branch, { "A11-1004": [PREDICT] }, ["A11-1004"]);
  const url = "https://github.com/a11ign/announcement-emulator/pull/350";
  pool.store.set({ ...pool.store.get(), entries: pool.store.get().entries.map((entry) => ({ ...entry, phase: "finished" as const, outcome: { kind: "ready-pr" as const, prs: [{ repo: REPO, url }] }, pullStates: { [url]: "open" as const }, pullFiles: { [url]: [] } })) });
  await pass(pool);
  assert.deepEqual(footprintOf(pool.entry("A11-1004")), [`${REPO}:${PREDICT}`]);
  land(branch, SPLIT);
  await pass(pool);
  assert.deepEqual(footprintOf(pool.entry("A11-1004")), []);
});

test("HEY-444: a Region path that is gone claims nothing, at work or queued, not the whole repository", async () => {
  const branch = branchWith(PREDICT);
  const pool = movedPool(branch, { "A11-1004": [], "A11-999": [] }, ["A11-1004"]);
  pool.store.set({ ...pool.store.get(), entries: pool.store.get().entries.map((entry) => ({ ...entry, regionPaths: [`:${PREDICT}`], committedFiles: [] })) });
  land(branch, SPLIT);
  await pass(pool);
  assert.deepEqual(claimOf(pool.entry("A11-999")), { paths: [], repoWide: null });
  assert.deepEqual(holderClaimOf(pool.entry("A11-1004")), { paths: [], repoWide: null });
});

test("HEY-444: a renamed path is compared by its new name", async () => {
  const branch = branchWith(PREDICT);
  const pool = movedPool(branch, { "A11-1004": [PREDICT], "A11-999": ["middleware/runtime/forecast.py"] }, ["A11-1004"]);
  await pass(pool);
  assert.equal(waitOf(pool), null);
  land(branch, { ...SPLIT, rows: [{ status: "R", path: PREDICT, to: "middleware/runtime/forecast.py" }] });
  await pass(pool);
  assert.equal(waitOf(pool)?.path, "middleware/runtime/forecast.py");
});

test("HEY-444: a worker at work whose plan's only file is gone holds no one by its whole repository", async () => {
  const branch = branchWith(PREDICT);
  const pool = movedPool(branch, { "A11-1004": [PREDICT], "A11-999": ["middleware/runtime/other.py"] }, ["A11-1004"]);
  pool.store.set({ ...pool.store.get(), entries: pool.store.get().entries.map((entry) => ({ ...entry, committedFiles: [] })) });
  land(branch, SPLIT);
  await pass(pool);
  assert.deepEqual(holderClaimOf(pool.entry("A11-1004")), { paths: [], repoWide: null });
});
