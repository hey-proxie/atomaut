/** HEY-610: the board holds a review's scope to 6 GB plus each lease held in it, never under what the scope holds, and a review at its cap stops its command and not its reviewer */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { memoryLines } from "../../install/service/service-memory.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { asked, madeUpDesk, UNIT_A } from "../jobserver/desk.test.support.ts";
import type { Lease } from "../jobserver/index.types.ts";
import { UNSCOPED_OOM_SCORE } from "../jobserver/leased-command/command-cap.ts";
import { PANE_OOM_SCORE } from "../run-scope/pane-score.ts";
import { capScopeArguments } from "../run-scope/scope.ts";
import { liveCapSeams, reviewCapBytes, ReviewCaps } from "./review-cap.ts";
import type { CapLook } from "./review-cap.types.ts";
import { isReviewScope, REVIEW_BASE_BYTES } from "./review-scope.ts";

const GB = 1024 ** 3;
const UNIT = "agent-org-run-reviewer_3173";
const SCOPE = `${UNIT}-1798590352527.scope`;

const lease = (over: Partial<Lease>): Lease => ({ id: "l", unit: UNIT, name: "lint", jobs: 1, memoryBytes: 2 * GB, pid: 1, at: 0, baselineBytes: 0, ...over });

test("HEY-610: a review is held to 6 GB, plus what each lease held in it allows, and back down as one ends", () => {
  const first = lease({ memoryBytes: 2 * GB, allowedBytes: 3 * GB });
  const second = lease({ id: "m", memoryBytes: 6 * GB });
  assert.equal(reviewCapBytes([], UNIT), 6 * GB);
  assert.equal(reviewCapBytes([first], UNIT), 9 * GB, "what it is allowed, not the lower booking");
  assert.equal(reviewCapBytes([first, second], UNIT), 15 * GB);
  assert.equal(reviewCapBytes([second], UNIT), 12 * GB);
});

test("HEY-610: a lease of another run, or of a command with a scope of its own, raises no review's cap, and a cap is whole pages", () => {
  assert.equal(reviewCapBytes([lease({ unit: "agent-org-run-reviewer_1" }), lease({ scope: `${UNIT}-cmd-1.scope` })], UNIT), 6 * GB);
  assert.equal(reviewCapBytes([lease({ memoryBytes: 4097 })], UNIT), 6 * GB + 4096);
});

test("HEY-610: only the scope of a review's pane is a review's scope", () => {
  assert.equal(isReviewScope(SCOPE), true);
  assert.equal(isReviewScope(`${UNIT}-cmd-771.scope`), false);
  assert.equal(isReviewScope("agent-org-run-HEY_1-771.scope"), false);
  assert.equal(isReviewScope("agent-org-run-reviewer_agent_org_12-771.scope"), true);
});

/** A look that shows the review's scope beside a ticket run's, with `leases`, of a board that has settled. */
const lookOf = (leases: readonly Lease[] = []): CapLook => ({ scopes: [{ scope: SCOPE, unit: UNIT }, { scope: "agent-org-run-HEY_1-7.scope", unit: UNIT_A }], leases, isSettled: true });

/** A scope under 12 GB that holds `anonymous` and `shared` bytes is not written for a `look` that has no lease. */
async function assertKept(anonymous: number, shared: number, look: CapLook): Promise<void> {
  const scope = scopeShowing({ max: String(12 * GB), swap: "0", anonymous, shared });
  await scope.caps.apply(look);
  assert.deepEqual(scope.writes, [], `${anonymous} ${shared} ${look.isSettled}`);
}

/** A review's scope that shows the caps `max` and `swap`, and `anonymous` and `shared` bytes held, under a `ReviewCaps`; `refuse` has the manager refuse, and `isGone` is one that has ended. */
function scopeShowing({ max = "max", swap = "max" as string | null, anonymous = 0, shared = 0, refuse = false, isGone = false }) {
  const writes: (readonly string[])[] = [];
  const logged: string[] = [];
  const files: Record<string, string> = { "memory.max": `${max}\n`, ...(swap !== null && { "memory.swap.max": `${swap}\n` }), "memory.stat": `anon ${anonymous}\nfile 999999999999\nshmem ${shared}\n` };
  const state = { isGone, refuse };
  const caps = new ReviewCaps({
    sliceDir: async () => "/slice",
    read: async (path) => {
      const file = path.replace(`/slice/${SCOPE}/`, "");
      if (state.isGone || files[file] === undefined) throw new Error("ENOENT");
      return files[file];
    },
    busctl: async (commandArguments) => {
      if (state.refuse) throw new Error("Access denied\nmore");
      writes.push(commandArguments);
    },
    log: (line) => void logged.push(line),
  });
  return { caps, writes, logged, files, state };
}

test("HEY-610: a review's scope with no cap is given 6 GB and no swap, no other scope is written, and one that has its cap is left", async () => {
  const scope = scopeShowing({});
  await scope.caps.apply(lookOf());
  assert.deepEqual(scope.writes, [capScopeArguments(SCOPE, 6 * GB)]);
  assert.deepEqual(scope.writes[0].slice(5), ["SetUnitProperties", "sba(sv)", SCOPE, "true", "2", "MemoryMax", "t", String(6 * GB), "MemorySwapMax", "t", "0"]);
  Object.assign(scope.files, { "memory.max": `${6 * GB}\n`, "memory.swap.max": "0\n" });
  await scope.caps.apply(lookOf());
  assert.equal(scope.writes.length, 1);
});

test("HEY-610: a scope with its cap that may still swap is written", async () => {
  const scope = scopeShowing({ max: String(6 * GB), swap: "max" });
  await scope.caps.apply(lookOf());
  assert.equal(scope.writes.length, 1);
});

test("HEY-610: a lease raises the cap at once, whatever the scope holds and before a restarted board has settled", async () => {
  const scope = scopeShowing({ max: String(6 * GB), swap: "0", anonymous: 7 * GB });
  await scope.caps.apply({ ...lookOf([lease({})]), isSettled: false });
  assert.deepEqual(scope.writes, [capScopeArguments(SCOPE, 8 * GB)]);
});

test("HEY-610: a cap is not lowered while the scope's anonymous and shared memory is over the new one, nor before the board has settled", async () => {
  await assertKept(7 * GB, 0, lookOf());
  await assertKept(4 * GB, 3 * GB, lookOf());
  await assertKept(1 * GB, 0, { ...lookOf(), isSettled: false });
  const freed = scopeShowing({ max: String(12 * GB), swap: "0", anonymous: 4 * GB, shared: 2 * GB });
  await freed.caps.apply(lookOf());
  assert.deepEqual(freed.writes, [capScopeArguments(SCOPE, 6 * GB)], "page cache is reclaimed, so it holds nothing back");
});

test("HEY-610: a refused write is said once while it lasts, and a scope that is gone is not said at all", async () => {
  const scope = scopeShowing({ refuse: true });
  await scope.caps.apply(lookOf());
  await scope.caps.apply(lookOf());
  assert.deepEqual(scope.logged, [`jobserver: the memory cap of the review's scope ${SCOPE} cannot be written: Access denied`]);
  scope.state.refuse = false;
  await scope.caps.apply(lookOf());
  scope.state.refuse = true;
  await scope.caps.apply(lookOf());
  assert.equal(scope.logged.length, 2, "said again after a write that worked");
  const gone = scopeShowing({ isGone: true });
  await gone.caps.apply(lookOf());
  assert.deepEqual([gone.writes, gone.logged], [[], []]);
});

test("HEY-610: the desk says when a lease is given and when it ends, so the cap need not wait for a look", () => {
  const { desk, world } = madeUpDesk();
  let changes = 0;
  Object.assign(world, { changed: () => { changes += 1; } });
  const { answers } = asked(desk, { pid: 1 });
  assert.equal(changes, 1);
  const [granted] = answers;
  assert.ok(granted.ok);
  desk.release(granted.lease.id);
  assert.equal(changes, 2);
});

test("HEY-610: at a review's cap the command is stopped first, then the reviewer's pane, and the board last", () => {
  const board = Number(/OOMScoreAdjust=(\d+)/.exec(memoryLines("instance"))?.[1]);
  assert.deepEqual([UNSCOPED_OOM_SCORE, PANE_OOM_SCORE, board], [1000, 500, 100]);
  assert.equal(REVIEW_BASE_BYTES, 6 * GB);
});

test("HEY-610: a kernel that accounts no swap shows none to take away", async () => {
  const scope = scopeShowing({ max: String(6 * GB), swap: null });
  await scope.caps.apply(lookOf());
  assert.deepEqual(scope.writes, []);
});

test("HEY-610: a write refused because the scope ended meanwhile is not said", async () => {
  const logged: string[] = [];
  let isGone = false;
  const caps = new ReviewCaps({
    sliceDir: async () => "/slice",
    read: async (path) => {
      if (isGone) throw new Error("ENOENT");
      return path.endsWith("memory.stat") ? "anon 0\nshmem 0\n" : "max\n";
    },
    busctl: async () => {
      isGone = true;
      throw new Error("Unit not loaded");
    },
    log: (line) => void logged.push(line),
  });
  await caps.apply(lookOf());
  assert.deepEqual([isGone, logged], [true, []]);
});

test("HEY-610: the machine's own reads give a file of a scope as text", async () => {
  const file = join(temporaryDirectory("review-cap-"), "memory.max");
  writeFileSync(file, "max\n");
  assert.equal(await liveCapSeams(async () => null, async () => {}, () => {}).read(file), "max\n");
});
