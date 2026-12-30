import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { captureStderr } from "../pool/fixtures/run-setup-fixture.test.support.ts";
import { movedFieldsOf } from "../pool-settle/plan-writes.ts";
import { followOverlaps } from "../pool-start/pool-overlap.ts";
import { reviewRound, talkRound } from "../queue/queue-entries-and-outcomes/resumed-rounds.ts";
import { queueNextStep } from "../queue/steps/queue-next-step.ts";
import { planReadOf, recordStampedPlan, replan } from "../queue/ticket-reads/queue-ticket-text.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { branchWith, land, movedPool, PREDICT, REPO, SPLIT } from "./moved.test.support.ts";
import type { Branch, Commit } from "./moved.test.support.types.ts";
import type { Change } from "./read.test.types.ts";
import { MOVED_TTL_MS, movesNow, readMoved, takeMovedToRead } from "./read.ts";
import { stampForMoves } from "./stamp.ts";

const NEW = "middleware/runtime/forecast.py";
const commit = (id: string, rows: Commit["rows"], over: Partial<Commit> = {}): Commit => ({ commit: id.repeat(40), at: "2026-12-26T16:00:00Z", subject: `refactor: move (#${id === "1" ? 11 : 12})`, rows, ...over });
const rename = (id: string, path: string, to: string): Commit => commit(id, [{ status: "R", path, to }]);

/** The moved paths after one removal of {@link PREDICT}, as `over` changes its commit. */
const removed = (over: Partial<Commit>) => movedAfter(after([PREDICT], commit("1", [{ status: "D", path: PREDICT }], over)));

/** The moved paths after `length` renames in a chain from {@link PREDICT}. */
const chained = (length: number) => movedAfter(after([PREDICT], ...Array.from({ length }, (_, at) => link(at))));

/** The commit that moves the chain's link `at` on. */
const link = (at: number): Commit => rename(String(at + 1), at === 0 ? PREDICT : `p${at}.py`, `p${at + 1}.py`);

/** The moved paths A11-999, planned on `claimed`, holds after one pass over `branch`. */
async function movedAfter(branch: Branch, claimed = PREDICT) {
  const pool = movedPool(branch, { "A11-999": [claimed] });
  await readMoved(pool.context, takeMovedToRead(pool.context));
  followOverlaps(pool.context);
  return pool.entry("A11-999").movedPaths;
}

/** A branch that held `before` and then had `commits` land on it. */
function after(before: string[], ...commits: Commit[]): Branch {
  const branch = branchWith(...before);
  for (const each of commits) land(branch, each);
  return branch;
}

test("HEY-444: a plain rename gives the path its new name and the pull request that moved it", async () => {
  const moved = await movedAfter(after([PREDICT], rename("1", PREDICT, NEW)));
  assert.deepEqual(moved, [{ from: `${REPO}:${PREDICT}`, to: `${REPO}:${NEW}`, pull: 11, commit: "1".repeat(40), at: "2026-12-26T16:00:00Z" }]);
});

test("HEY-444: a path the plan is to create is not on the branch either, and is no moved path", async () => {
  const branch = after([PREDICT], rename("1", PREDICT, NEW));
  assert.equal(await movedAfter(branch, "middleware/runtime/new.py"), undefined);
});

test("HEY-444: a file removed only by a pull request that is not merged is still on the branch, and holds", async () => {
  assert.equal(await movedAfter(branchWith(PREDICT)), undefined);
});

test("HEY-444: a removal from long before the plan was written, and one no pull request made, hold as before", async () => {
  assert.equal(await removed({ at: "2026-12-26T08:00:00Z" }), undefined, "older than the plan less 30 minutes");
  assert.equal(await removed({ subject: "drop it" }), undefined, "a direct push");
  const within = await removed({ at: "2026-12-26T08:45:00Z" });
  assert.equal(within?.[0].to, null, "within the margin");
});

test("HEY-444: a folder is renamed only when every file under it went to one new folder", async () => {
  const files = ["old/a.py", "old/deep/b.py"];
  const to = async (first: string, second: string | null) => {
    const rows = [{ status: "R", path: files[0], to: first }, second === null ? { status: "D", path: files[1] } : { status: "R", path: files[1], to: second }];
    const moved = await movedAfter(after(files, commit("1", rows)), "old/");
    return moved?.[0].to;
  };
  assert.equal(await to("new/a.py", "new/deep/b.py"), `${REPO}:new/`);
  assert.equal(await to("new/a.py", "other/deep/b.py"), null);
  assert.equal(await to("new/a.py", null), null);
  assert.equal(await to("new/c.py", "new/deep/b.py"), null);
});

test("HEY-444: a new name that moved again is followed, five times at most", async () => {
  const [twice, six, seven] = [await chained(2), await chained(6), await chained(7)];
  assert.deepEqual([twice?.[0].to, twice?.[0].pull], [`${REPO}:p2.py`, 12]);
  assert.equal(six?.[0].to, `${REPO}:p6.py`);
  assert.equal(seven?.[0].to, null);
});

test("HEY-444: a merged pull request's file list is read once, and nothing is fetched or asked of the code host", async () => {
  const branch = after([PREDICT, "b.py"], rename("1", PREDICT, NEW));
  const pool = movedPool(branch, { "A11-999": [PREDICT, "b.py"] });
  const read = async () => {
    pool.clock.at += MOVED_TTL_MS;
    return readMoved(pool.context, takeMovedToRead(pool.context));
  };
  const diffs = () => branch.calls.filter(([command]) => command === "diff").map((each) => each.at(-1));
  assert.equal(await read(), true);
  const listings = branch.calls.filter(([command]) => command === "ls-tree").length;
  assert.equal(await read(), false);
  assert.equal(branch.calls.filter(([command]) => command === "ls-tree").length, listings, "an unchanged branch is not searched again");
  land(branch, commit("2", [{ status: "D", path: "b.py" }]));
  assert.equal(await read(), true);
  assert.deepEqual(diffs(), ["1".repeat(40), "2".repeat(40)]);
  assert.deepEqual(branch.calls.filter(([command]) => command === "fetch" || command === "ls-remote"), []);
});

test("HEY-444: a repository is read at most once a minute", () => {
  const pool = movedPool(branchWith(PREDICT), { "A11-999": [PREDICT] });
  assert.equal(takeMovedToRead(pool.context).size, 1);
  Object.assign(pool.clock, { at: pool.clock.at + MOVED_TTL_MS - 1 });
  assert.equal(takeMovedToRead(pool.context).size, 0);
  pool.clock.at += 1;
  assert.equal(takeMovedToRead(pool.context).size, 1);
});

test("HEY-444: a failed read keeps the last answer and is logged once", async () => {
  const branch = after([PREDICT], rename("1", PREDICT, NEW));
  const pool = movedPool(branch, { "A11-999": [PREDICT] });
  const read = async () => {
    pool.clock.at += MOVED_TTL_MS;
    await readMoved(pool.context, takeMovedToRead(pool.context));
    followOverlaps(pool.context);
  };
  await read();
  branch.broken = true;
  const written = await captureStderr(async () => {
    await read();
    await read();
  });
  assert.equal(pool.entry("A11-999").movedPaths?.[0].to, `${REPO}:${NEW}`);
  assert.equal(String(written).split("could not be read").length - 1, 1);
});

test("HEY-444: a pool that has not read a repository yet keeps what its runs hold of it", () => {
  const pool = movedPool(branchWith(), { "A11-999": [PREDICT] });
  const held = { from: `${REPO}:${PREDICT}`, to: null, pull: 343, commit: SPLIT.commit, at: SPLIT.at };
  pool.store.set({ ...pool.store.get(), entries: pool.store.get().entries.map((entry) => ({ ...entry, movedPaths: [held] })) });
  followOverlaps(pool.context);
  assert.deepEqual(pool.entry("A11-999").movedPaths, [held]);
});

test("HEY-444: a next step and a review round keep the time the plan was read and what it was told", () => {
  const stamp = { updatedAt: null, ticketRead: "2026-12-26T09:00:00.000Z", told: ["r:a@c"], hash: "h", files: [], description: "", named: [] };
  const kept = { updatedAt: null, ticketRead: stamp.ticketRead, told: stamp.told };
  assert.deepEqual(planReadOf({ plannedAgainst: stamp }), { planRead: kept });
  assert.deepEqual(planReadOf({ planRead: kept }), { planRead: kept });
  assert.deepEqual(planReadOf({}), {});
  const { entry } = movedPool(branchWith(), { "A11-999": [PREDICT] });
  const planned = { ...entry("A11-999"), plannedAgainst: stamp, phase: "finished" as const };
  assert.deepEqual(reviewRound(planned, [], 1).planRead, kept);
  assert.deepEqual(talkRound(planned, 1).planRead, kept);
  const next = queueNextStep({ ...emptyQueue(1), entries: [planned] }, "A11-999", { step: { step: 1, of: 2, prs: [] }, now: 1 });
  assert.deepEqual(next.entries[0].planRead, kept);
});

test("HEY-444: a next step, queued long after the split, still counts it from the time its plan was read", async () => {
  const branch = after([PREDICT], commit("1", [{ status: "D", path: PREDICT }]));
  const pool = movedPool(branch, { "A11-999": [PREDICT] });
  const planRead = { updatedAt: null, ticketRead: "2026-12-26T09:00:00.000Z" };
  const queue = pool.store.get();
  const unstamped = queue.entries.map(({ plannedAgainst: _dropped, ...entry }) => ({ ...entry, queuedAt: Date.parse("2026-12-27T00:00:00.000Z"), planRead }));
  pool.store.set({ ...queue, entries: unstamped } as unknown as typeof queue);
  await readMoved(pool.context, takeMovedToRead(pool.context));
  followOverlaps(pool.context);
  assert.equal(pool.entry("A11-999").movedPaths?.[0].replan, "due");
});

/** What the board does about the plan of the run of {@link stampedAfterSplit}, as `change` leaves it. */
async function replanOf(change?: Change) {
  const pool = await stampedAfterSplit(change);
  return pool.entry("A11-999").movedPaths?.[0].replan;
}

/** A pool whose one queued run, planned on {@link PREDICT}, was split away, read and stamped once, as `change` leaves its entry and context. */
async function stampedAfterSplit(change: Change = {}) {
  const pool = movedPool(after([PREDICT], commit("1", [{ status: "D", path: PREDICT }])), { "A11-999": [PREDICT] });
  Object.assign(pool.context.settings, change.settings);
  pool.store.set({ ...pool.store.get(), entries: pool.store.get().entries.map((entry) => ({ ...entry, ...change.entry })) });
  await readMoved(pool.context, takeMovedToRead(pool.context));
  followOverlaps(pool.context);
  return pool;
}

test("HEY-444: a queued run is to be planned again, unless the board cannot, and a review round is neither", async () => {
  assert.equal(await replanOf(), "due");
  assert.equal(await replanOf({ settings: { planner: null } }), "cannot");
  assert.equal(await replanOf({ entry: { plannedAgainst: undefined } }), "cannot");
  assert.equal(await replanOf({ entry: { review: [] } }), undefined);
});

test("HEY-444: a move the plan was told of counts again only for a path its plan does not name", async () => {
  const pool = await stampedAfterSplit();
  const told = [`${REPO}:${PREDICT}@${"1".repeat(40)}`];
  const movedWith = async (paths: string[]) => {
    const stamp = present(pool.entry("A11-999").plannedAgainst, "the plan stamp of ticket A11-999");
    pool.store.set({ ...pool.store.get(), entries: pool.store.get().entries.map((entry) => ({ ...entry, paths, regionPaths: [`:${PREDICT}`], plannedAgainst: { ...stamp, told } })) });
    followOverlaps(pool.context);
    return pool.entry("A11-999").movedPaths?.length;
  };
  assert.equal(await movedWith([`${REPO}:${PREDICT}`]), undefined);
  assert.equal(await movedWith([]), 1, "the Region alone still names the old file");
});

test("HEY-444: a start whose read fails goes by what the run already holds", async () => {
  const pool = await stampedAfterSplit();
  Object.assign(pool.context, { git: async () => { throw new Error("no clone"); } });
  const written = await captureStderr(async () => {
    const moves = await movesNow(pool.context, pool.entry("A11-999"));
    assert.deepEqual(moves.map(({ from, to, added }) => [from, to, added]), [[`${REPO}:${PREDICT}`, null, []]]);
  });
  assert.ok(String(written).includes("could not be read"));
});

test("HEY-444: a re-plan is told of every move the plan before was told of, and of the new ones", () => {
  const { entry } = movedPool(branchWith(), { "A11-999": [PREDICT] });
  const stamp = { ...present(entry("A11-999").plannedAgainst, "the plan stamp of ticket A11-999"), told: ["r:a@1"] };
  const moved = [{ from: "r:b", to: null, pull: 1, commit: "2", at: "2026-12-26T16:00:00Z", added: [] }];
  const queue = { ...emptyQueue(1), entries: [{ ...entry("A11-999"), plannedAgainst: stamp }] };
  const again = replan(queue, "A11-999", { plan: { model: "opus", effort: "max" }, previous: [], change: undefined, moved }).entries[0];
  assert.deepEqual([again.movedTold, again.movedFor], [["r:a@1", "r:b@2"], moved]);
});

test("HEY-444: a path that was removed and made again is on the branch, so it holds as before", async () => {
  const removal = commit("1", [{ status: "D", path: PREDICT }]);
  const branch = after([PREDICT], removal, commit("2", [{ status: "A", path: PREDICT }]));
  assert.equal(await movedAfter(branch), undefined);
});

test("HEY-444: a removal no pull request made is read without failing and moves nothing", async () => {
  const branch = after([PREDICT], commit("1", [{ status: "D", path: PREDICT }], { subject: "wip" }));
  const written = await captureStderr(async () => assert.equal(await movedAfter(branch), undefined));
  assert.equal(String(written), "");
});

test("HEY-444: a removal before one run's plan was written does not count for that run, though another run's read reaches it", async () => {
  const pool = movedPool(after([PREDICT], commit("1", [{ status: "D", path: PREDICT }])), { "A11-1004": [PREDICT], "A11-999": [PREDICT] });
  const later = "2026-12-26T18:00:00.000Z";
  const entries = pool.store.get().entries.map((entry) => (entry.ticket.key === "A11-999" ? { ...entry, plannedAgainst: { ...present(entry.plannedAgainst, "the plan stamp of the queue entry"), ticketRead: later } } : entry));
  pool.store.set({ ...pool.store.get(), entries });
  await readMoved(pool.context, takeMovedToRead(pool.context));
  followOverlaps(pool.context);
  assert.deepEqual([pool.entry("A11-1004").movedPaths?.length, pool.entry("A11-999").movedPaths], [1, undefined]);
});

test("HEY-444: a run with no plan's read kept is not planned again, and its plan's files are not read", async () => {
  const { context, entry } = movedPool(branchWith(), { "A11-999": [PREDICT] });
  const gone = [{ from: `${REPO}:${PREDICT}`, to: null, pull: 343, commit: "c", at: "2026-12-26T16:00:00Z", added: [] }];
  assert.equal(await stampForMoves(context, { ...entry("A11-999"), planRead: undefined }, gone), undefined);
});

test("HEY-444: a plan's new stamp takes the moved records off the run", () => {
  const { entry } = movedPool(branchWith(), { "A11-999": [PREDICT] });
  const queue = { ...emptyQueue(1), entries: [{ ...entry("A11-999"), movedFor: [], movedTold: ["a@1"] }] };
  const [stamped] = recordStampedPlan(queue, "A11-999", { ...present(entry("A11-999").plannedAgainst, "the plan stamp of ticket A11-999") }).entries;
  assert.deepEqual([stamped.movedFor, stamped.movedTold], [undefined, undefined]);
});

test("HEY-444: a planner's round that amends a plan keeps the moves that plan was told of", () => {
  const { context, store, entry } = movedPool(branchWith(), { "A11-999": [PREDICT] });
  const read = { updatedAt: null, hash: "h", description: "", readAt: 0 };
  const stamp = { ...present(entry("A11-999").plannedAgainst, "the plan stamp of ticket A11-999"), told: ["a@1"] };
  store.set({ ...store.get(), entries: [{ ...entry("A11-999"), plannedAgainst: stamp }] });
  assert.deepEqual(movedFieldsOf(context, { key: "A11-999", moves: [], narrowings: [], briefed: undefined }, read).told, ["a@1"]);
});
