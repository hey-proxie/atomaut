/**
 * HEY-677: how many times git is asked by the read of moved paths, and that one read of a repository runs at a time. No program is started.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { present } from "../../lib/present.ts";
import { captureStderr } from "../pool/fixtures/run-setup-fixture.test.support.ts";
import { followOverlaps } from "../pool-start/pool-overlap.ts";
import { inTurn } from "./clone-memory.ts";
import { emptyHistory, removalSince } from "./history.ts";
import { branchWith, land, movedPool, REPO } from "./moved.test.support.ts";
import type { Branch, Commit, Pool } from "./moved.test.support.types.ts";
import { MOVED_TTL_MS, movesNow, readMoved, takeMovedToRead } from "./read.ts";

const paths = (count: number, folder: string): string[] => Array.from({ length: count }, (_, at) => `${folder}/${at}.py`);
const HERE = paths(150, "here");
const TO_CREATE = paths(50, "new");
const PLANS = { "A11-999": [...HERE, ...TO_CREATE] };

const removal = (id: string, path: string): Commit => ({ commit: id.repeat(40), at: "2026-12-26T16:00:00Z", subject: `drop (#${id})`, rows: [{ status: "D", path }] });

/** The searches and listings `branch` was asked since the last call, by name. */
const searches = (branch: Branch): string[] => asked(branch).filter((command) => command !== "rev-parse");

/** The git commands `branch` was asked since the last call, by name. */
function asked(branch: Branch): string[] {
  return branch.calls.splice(0).map(([first, second]) => (first === "--literal-pathspecs" ? second : first));
}

/** The paths each listing of `branch` named. */
const listedPaths = (branch: Branch): string[][] => branch.calls.filter(([, command]) => command === "ls-tree").map((call) => call.slice(call.indexOf("--") + 1));

async function pass(pool: Pool) {
  Object.assign(pool.clock, { at: pool.clock.at + MOVED_TTL_MS });
  const isChanged = await readMoved(pool.context, takeMovedToRead(pool.context));
  followOverlaps(pool.context);
  return isChanged;
}

const movedFrom = (pool: Pool): string[] => (pool.entry("A11-999").movedPaths ?? []).map(({ from }) => from.slice(REPO.length + 1));

test("HEY-677: 200 claimed paths take one listing and one search, and at the same commit nothing more", async () => {
  const branch = branchWith(...HERE);
  const pool = movedPool(branch, PLANS);
  await pass(pool);
  assert.deepEqual(searches(branch), ["ls-tree", "log"]);
  await pass(pool);
  await movesNow(pool.context, { ...pool.entry("A11-999"), paths: PLANS["A11-999"].map((path) => `${REPO}:${path}`) });
  assert.deepEqual(searches(branch), []);
});

test("HEY-677: a claim not asked before is all that is asked at the same commit", async () => {
  const branch = branchWith(...HERE, "also.py");
  const pool = movedPool(branch, PLANS);
  await pass(pool);
  branch.calls.length = 0;
  await movesNow(pool.context, { ...pool.entry("A11-999"), paths: [`${REPO}:also.py`, `${REPO}:${HERE[0]}`] });
  assert.deepEqual(listedPaths(branch), [["also.py"]]);
});

test("HEY-677: after the branch moves, one listing and one search of the commits it moved by, and a removal is in that read's answer", async () => {
  const branch = branchWith(...HERE);
  const pool = movedPool(branch, PLANS);
  await pass(pool);
  const first = branch.head;
  land(branch, removal("1", HERE[0]));
  branch.calls.length = 0;
  assert.equal(await pass(pool), true);
  const logs = branch.calls.filter(([command]) => command === "log");
  assert.deepEqual(logs.map((call) => call.slice(call.indexOf("--not"))), [["--not", `${first}^@`]]);
  assert.deepEqual(searches(branch), ["ls-tree", "log", "diff"]);
  assert.deepEqual(movedFrom(pool), [HERE[0]]);
  land(branch, removal("2", HERE[1]));
  await pass(pool);
  assert.deepEqual(searches(branch), ["ls-tree", "log", "diff"]);
  assert.deepEqual(movedFrom(pool), [HERE[0], HERE[1]], "the removal found before is kept");
});

test("HEY-677: a branch that did not move forward is searched whole again", async () => {
  const branch = branchWith(...HERE);
  const pool = movedPool(branch, PLANS);
  await pass(pool);
  land(branch, removal("1", HERE[0]));
  await pass(pool);
  Object.assign(branch, { head: "f".repeat(40), start: "", commits: [], present: new Set(HERE) });
  branch.calls.length = 0;
  await pass(pool);
  assert.deepEqual(movedFrom(pool), []);
  assert.equal(branch.calls.filter(([, command]) => command === "log").length, 1, "the whole line is searched for the paths that are not there");
});

test("HEY-677: a search too long for git's output is made one path at a time", async () => {
  const branch = branchWith();
  land(branch, removal("1", "a.py"));
  land(branch, removal("2", "b.py"));
  const pool = movedPool(branch, { "A11-999": ["a.py", "b.py"] });
  const { git } = pool.context;
  const short: typeof git = async (cwd, commandArguments) => {
    if (commandArguments.includes("log") && !commandArguments.includes("-1")) throw Object.assign(new RangeError("stdout maxBuffer length exceeded"), { code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" });
    return git(cwd, commandArguments);
  };
  Object.assign(pool.context, { git: short });
  await pass(pool);
  assert.deepEqual(movedFrom(pool), ["a.py", "b.py"]);
});

test("HEY-677: a claimed folder that a file took the place of is still moved once the file goes", async () => {
  const branch = branchWith("d/x.py");
  land(branch, { ...removal("1", "d/x.py"), rows: [{ status: "D", path: "d/x.py" }, { status: "A", path: "d" }] });
  const pool = movedPool(branch, { "A11-999": ["d/"] });
  await pass(pool);
  land(branch, removal("2", "d"));
  await pass(pool);
  assert.deepEqual(movedFrom(pool), ["d/"]);
});

test("HEY-677: a path removed and put back at a later commit is not moved, though its removal is kept", async () => {
  const branch = branchWith("a.py");
  const pool = movedPool(branch, { "A11-999": ["a.py"] });
  await pass(pool);
  land(branch, removal("1", "a.py"));
  await pass(pool);
  assert.deepEqual(movedFrom(pool), ["a.py"]);
  land(branch, { ...removal("2", "a.py"), rows: [{ status: "A", path: "a.py" }] });
  await pass(pool);
  assert.deepEqual(movedFrom(pool), []);
});

test("HEY-677: a branch that moved past the claimed paths changes no answer", async () => {
  const branch = branchWith("a.py", "other.py");
  land(branch, removal("1", "a.py"));
  const pool = movedPool(branch, { "A11-999": ["a.py"] });
  assert.equal(await pass(pool), true);
  land(branch, removal("2", "other.py"));
  assert.equal(await pass(pool), false);
});

test("HEY-677: a removal kept from an earlier search counts only from the time asked", () => {
  const removed = { commit: "c", at: "2026-12-26T16:00:00Z", subject: "drop (#1)" };
  const history = { ...emptyHistory(), removals: new Map([["a.py", { since: 0, removal: removed }]]) };
  assert.equal(removalSince(history, "a.py", Date.parse("2026-12-26T16:00:00.500Z")), removed);
  assert.equal(removalSince(history, "a.py", Date.parse("2026-12-26T16:00:01Z")), null);
});

test("HEY-677: a commit the clone no longer has leaves the whole line to search", async () => {
  const branch = branchWith("a.py");
  const pool = movedPool(branch, { "A11-999": ["a.py"] });
  await pass(pool);
  const { git } = pool.context;
  const pruned: typeof git = async (cwd, commandArguments) => {
    if (commandArguments.includes("--not")) throw new Error("fatal: bad object");
    return git(cwd, commandArguments);
  };
  Object.assign(pool.context, { git: pruned });
  land(branch, removal("1", "other.py"));
  land(branch, removal("2", "a.py"));
  Object.assign(branch, { commits: branch.commits.slice(0, 1) });
  await pass(pool);
  assert.deepEqual(movedFrom(pool), ["a.py"]);
});

test("HEY-677: paths no run claims any more are not listed again", async () => {
  const branch = branchWith("a.py", "b.py");
  const pool = movedPool(branch, { "A11-999": ["a.py", "b.py"] });
  await pass(pool);
  const queue = pool.store.get();
  pool.store.set({ ...queue, entries: queue.entries.map((entry) => ({ ...entry, paths: [`${REPO}:a.py`] })) });
  await pass(pool);
  land(branch, removal("1", "other.py"));
  branch.calls.length = 0;
  await pass(pool);
  assert.deepEqual(listedPaths(branch), [["a.py"]]);
});

/** A pool over `branch` whose git answers `ls-tree` only once `release` is called, and whose read limit is short. `reached` resolves when it is asked. */
function slowPool(branch: Branch) {
  const pool = movedPool(branch, { "A11-999": ["gone.py"] });
  const { git } = pool.context;
  const [held, reached] = [Promise.withResolvers<null>(), Promise.withResolvers<null>()];
  const slow: typeof git = async (cwd, commandArguments) => {
    const answer = await git(cwd, commandArguments);
    if (!commandArguments.includes("ls-tree")) return answer;
    reached.resolve(null);
    await held.promise;
    return answer;
  };
  Object.assign(pool.context, { git: slow, readMs: 20 });
  return { pool, reached: reached.promise, release: () => { held.resolve(null); } };
}

const run = (pool: Pool) => present(pool.entry("A11-999"), "the run");

/** Wait for a start's read of `pool`, which takes its turn after the late one, so that one has ended. */
const afterTheLateRead = (pool: Pool) => movesNow(pool.context, run(pool));

/** A whole read of another pool's clone, which takes longer than a start's read would take to ask its git if it did not wait its turn. */
async function aWholeReadElsewhere() {
  const other = movedPool(branchWith(), { "A11-999": ["x.py"] });
  await movesNow(other.context, run(other));
}

test("HEY-677: a read that passes its limit keeps its answer, and no second read starts beside it", async () => {
  const branch = branchWith();
  land(branch, removal("1", "gone.py"));
  const { pool, release } = slowPool(branch);
  const written = await captureStderr(async () => { await pass(pool); });
  assert.match(String(written), /did not finish within/);
  Object.assign(pool.clock, { at: pool.clock.at + MOVED_TTL_MS });
  assert.deepEqual(takeMovedToRead(pool.context).keys().toArray(), []);
  release();
  Object.assign(pool.context, { readMs: 10_000 });
  await afterTheLateRead(pool);
  followOverlaps(pool.context);
  assert.deepEqual(movedFrom(pool), ["gone.py"]);
  Object.assign(pool.clock, { at: pool.clock.at + MOVED_TTL_MS });
  assert.deepEqual(takeMovedToRead(pool.context).keys().toArray(), [REPO], "a read that ended is no longer under way");
});

test("HEY-677: a read whose git never ends is given up on, and the next one starts", async () => {
  const branch = branchWith("gone.py");
  const { pool } = slowPool(branch);
  Object.assign(pool.context, { readMs: 2 });
  await captureStderr(async () => { await pass(pool); });
  await sleep(200);
  Object.assign(pool.clock, { at: pool.clock.at + MOVED_TTL_MS });
  assert.deepEqual(takeMovedToRead(pool.context).keys().toArray(), [REPO]);
});

test("HEY-677: a read given up on shares no history with the reads after it", async () => {
  const memory = { history: emptyHistory(), diffs: new Map(), turn: Promise.resolve(), isReading: false };
  const { history } = memory;
  await inTurn(memory, async () => "read", 10_000);
  await memory.turn;
  assert.equal(memory.history, history, "a read that ended in time hands its history on");
  void inTurn(memory, () => Promise.withResolvers<null>().promise, 2);
  await memory.turn;
  assert.notEqual(memory.history, history);
});

test("HEY-677: a start waits for the read under way and then asks at the commit the branch is at by then", async () => {
  const branch = branchWith("gone.py");
  const { pool, reached, release } = slowPool(branch);
  Object.assign(pool.context, { readMs: 10_000 });
  const passing = readMoved(pool.context, takeMovedToRead(pool.context));
  await reached;
  const starting = movesNow(pool.context, run(pool));
  await aWholeReadElsewhere();
  assert.equal(branch.calls.filter(([command]) => command === "rev-parse").length, 2, "only the pass's read has asked");
  land(branch, removal("1", "gone.py"));
  release();
  await passing;
  const moved = await starting;
  assert.deepEqual(moved.map(({ from }) => from), [`${REPO}:gone.py`]);
});
