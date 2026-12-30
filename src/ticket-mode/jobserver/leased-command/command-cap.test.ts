/** HEY-294: what a command's memory cap is, when it rises, and what a stopped command is told */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import type { NextAllowed, UnitControl } from "../index.types.ts";
import { capArguments, capOf, oomCountOf, raiseCap, scopeEnd, sliceOf, stoppedWords } from "./command-cap.ts";
import type { Capped, TellStopped } from "./command-cap.types.ts";

const GB = 1024 ** 3;
const SCOPE = "agent-org-run-HEY_1-cmd-1.scope";

/** Assert that a scope whose `MemoryMax` is `present` is only read when a lease of 8 GB asks for its cap. */
async function assertKept(present: string): Promise<void> {
  const kept = manager([{ MemoryMax: present }]);
  assert.equal(await raiseCap(kept.control, SCOPE, 8 * GB), null);
  assert.deepEqual(kept.calls.map(([verb]) => verb), ["show"]);
}

/** A `systemctl` that answers each `show` with the next of `shown`, keeping the last, refuses the verb `failing`, and records its calls. */
function manager(shown: readonly Record<string, string>[], failing?: string) {
  const calls: (readonly string[])[] = [];
  const pauses: number[] = [];
  const left = [...shown];
  const control: UnitControl = {
    systemctl: async (commandArguments) => {
      calls.push(commandArguments);
      if (commandArguments[0] === failing) throw new Error(`${failing} refused`);
      if (commandArguments[0] !== "show") return "";
      const unit = left.length > 1 ? present(left.shift(), "the next unit properties to show") : left[0];
      return Object.entries(unit).map(([name, value]) => `${name}=${value}\n`).join("");
    },
    pause: async (ms) => void pauses.push(ms),
  };
  return { control, calls, pauses };
}

const oom = (peak: number, cap: number) => ({ ActiveState: "failed", Result: "oom-kill", MemoryPeak: String(peak), MemoryMax: String(cap) });

test("HEY-294: the cap is the lease and half of it, at least 2 GB and at most 4 GB more", () => {
  assert.deepEqual([1, 8, 20].map((gb) => capOf(gb * GB) / GB), [3, 12, 24]);
  assert.deepEqual(capArguments(3 * GB), ["-p", `MemoryMax=${3 * GB}`, "-p", "MemorySwapMax=0", "-p", "OOMPolicy=kill"]);
});

test("HEY-294: a command stopped at its cap is told the lease and headroom, and the failed scope is forgotten", async () => {
  const made = manager([oom(12 * GB, 12 * GB)]);
  assert.equal(await stoppedWords(made.control, { name: "probe", scope: SCOPE, leasedBytes: 8 * GB }),
    "budget: probe was stopped: it grew past 12.0 GB (8.0 GB leased and 4.0 GB of headroom). Find what grows, start fewer jobs, or name what it takes with --memory=<size>");
  assert.deepEqual(made.calls.at(-1), ["reset-failed", SCOPE]);
});

test("HEY-294: an elastic command is told the cap without a lease figure", async () => {
  const made = manager([oom(12 * GB, 12 * GB)]);
  assert.equal(await stoppedWords(made.control, { name: "replay", scope: SCOPE, leasedBytes: null }),
    "budget: replay was stopped: it grew past 12.0 GB, its lease and headroom. Find what grows, start fewer jobs, or name what it takes with --memory=<size>");
});

test("HEY-294: a command killed for memory under its cap is told the host ran out", async () => {
  const made = manager([oom(5 * GB, 12 * GB)]);
  assert.equal(await stoppedWords(made.control, { name: "probe", scope: SCOPE, leasedBytes: 8 * GB }), "budget: probe was stopped by the kernel at 5.0 GB: the host was out of memory");
});

const PROBE: Capped = { name: "probe", scope: SCOPE, leasedBytes: GB };
const NO_PEAK = { LoadState: "loaded", ActiveState: "failed", Result: "oom-kill", MemoryPeak: "[not set]", MemoryMax: String(3 * GB) };
const memoryLine = (what: string): string => `budget: probe was killed for memory (exit code 137), but ${what} could not be read, so whether it reached its cap is not known`;
const UNKNOWN = "budget: probe was killed (exit code 137), and why is not known: ";

/** What `capped` is told of a scope that shows `unit`, and every stop the board was told of. */
async function stopOf(unit: Record<string, string>, capped: Capped = PROBE) {
  const told: Parameters<TellStopped>[0][] = [];
  const made = manager([unit]);
  const words = await stoppedWords(made.control, capped, async (figures) => {
    told.push(figures);
    return null;
  });
  return { words, told, calls: made.calls };
}

test("HEY-483: a killed command whose scope cannot be read is told that, and why", async () => {
  assert.equal(await stoppedWords(manager([], "show").control, PROBE), `${UNKNOWN}its scope could not be read (show refused)`);
});

test("HEY-483: a killed command whose scope does not say oom-kill is told the result systemd gave, and the board is not told", async () => {
  const { words, told, calls } = await stopOf({ LoadState: "loaded", ActiveState: "inactive", Result: "success", MemoryPeak: "1", MemoryMax: "2" }, { ...PROBE, oomRise: 1 });
  assert.equal(words, "budget: probe was killed (exit code 137), and systemd does not say it was for memory (Result=success)");
  assert.deepEqual([told, calls.map(([verb]) => verb)], [[], ["show"]]);
  assert.ok(present(calls[0].at(-1), "the last argument of the first call").includes("LoadState"), "LoadState is asked for");
});

test("HEY-483: a killed command whose scope is forgotten is told that", async () => {
  const { words, told } = await stopOf({ LoadState: "not-found", ActiveState: "inactive", Result: "success", MemoryPeak: "[not set]", MemoryMax: "infinity" });
  assert.equal(words, `${UNKNOWN}systemd has already forgotten its scope`);
  assert.deepEqual(told, []);
});

test("HEY-483: with no peak kept and the slice's oom count risen, the command is told it grew past its cap, and the board is told the cap", async () => {
  const { words, told, calls } = await stopOf(NO_PEAK, { ...PROBE, oomRise: 1 });
  assert.equal(words, "budget: probe was stopped: it grew past 3.0 GB (1.0 GB leased and 2.0 GB of headroom). Find what grows, start fewer jobs, or name what it takes with --memory=<size>");
  assert.deepEqual(told, [{ peakBytes: 3 * GB, capBytes: 3 * GB }]);
  assert.deepEqual(calls.at(-1), ["reset-failed", SCOPE]);
});

test("HEY-483: with no peak kept and no rise of the oom count, the host is said to have been out of memory, and the board is not told", async () => {
  const { words, told } = await stopOf(NO_PEAK, { ...PROBE, oomRise: 0 });
  assert.equal(words, "budget: probe was stopped by the kernel: the host was out of memory (systemd kept no peak for it)");
  assert.deepEqual(told, []);
});

test("HEY-483: a memory kill whose figures cannot be read says which, and the board is not told", async () => {
  const { words, told } = await stopOf(NO_PEAK);
  assert.deepEqual([words, told], [memoryLine("its peak memory and its slice's oom count"), []]);
  const uncapped = await stopOf({ ...NO_PEAK, MemoryMax: "infinity" }, { ...PROBE, oomRise: 1 });
  assert.deepEqual([uncapped.words, uncapped.told], [memoryLine("its cap"), []]);
});

test("HEY-483: the slice's oom count is read from the oom line alone, and the slice from the cgroup's path", () => {
  assert.equal(oomCountOf("low 0\nhigh 0\nmax 9\noom_kill 7\noom 3\noom_group_kill 5\n"), 3);
  assert.deepEqual([oomCountOf("oom_kill 7\n"), oomCountOf(null)], [null, null]);
  assert.equal(sliceOf("/user.slice/app.slice/a.scope"), "/user.slice/app.slice");
  assert.equal(sliceOf("/user.slice/app.slice/a.service/inner"), "/user.slice/app.slice");
  assert.equal(sliceOf("/user.slice/app.slice"), "/user.slice/app.slice");
  assert.deepEqual([sliceOf("/"), sliceOf("/init.scope"), sliceOf(null)], [null, null, null]);
});

test("HEY-294: a scope that has not settled is read again, for 10 seconds after a kill and no longer", async () => {
  const settling = manager([{ ActiveState: "active", Result: "success" }, oom(3 * GB, 3 * GB)]);
  assert.match(await stoppedWords(settling.control, { name: "probe", scope: SCOPE, leasedBytes: GB }), /grew past 3\.0 GB/);
  assert.deepEqual(settling.pauses, [100]);
  const stuck = manager([{ ActiveState: "active", Result: "success" }]);
  assert.equal(await stoppedWords(stuck.control, PROBE), `${UNKNOWN}its scope was still active after 10 seconds`);
  assert.equal(stuck.pauses.reduce((total, ms) => total + ms, 0), 10_000);
  const broken = manager([{ ActiveState: "active", Result: "success" }]);
  await scopeEnd(broken.control, SCOPE);
  assert.equal(broken.pauses.reduce((total, ms) => total + ms, 0), 2000, "a break-check's scope is waited for no longer than before");
});

test("HEY-294: a cap rises to a larger lease's, is never lowered, and a scope with no cap gets none", async () => {
  const raised = manager([{ MemoryMax: String(3 * GB) }]);
  assert.equal(await raiseCap(raised.control, SCOPE, 8 * GB), null);
  assert.deepEqual(raised.calls.at(-1), ["set-property", "--runtime", SCOPE, `MemoryMax=${12 * GB}`]);
  for (const present of [String(24 * GB), "infinity"]) await assertKept(present);
  assert.equal(await raiseCap(manager([{ MemoryMax: "1" }], "set-property").control, SCOPE, GB), "set-property refused");
});

test("HEY-439: how a scope ended is answered as data, a failed one is forgotten, and one that cannot be read is null", async () => {
  const made = manager([{ ActiveState: "failed", Result: "timeout", MemoryPeak: "10", MemoryMax: "20" }]);
  assert.deepEqual(await scopeEnd(made.control, SCOPE), { result: "timeout", peakBytes: 10, capBytes: 20 });
  assert.deepEqual(made.calls.at(-1), ["reset-failed", SCOPE]);
  assert.equal(await scopeEnd(manager([], "show").control, SCOPE), null);
});

test("HEY-467: a scope that settles after 5 seconds is cleared, and the board is told before that", async () => {
  const running = Array.from({ length: 50 }, () => ({ ActiveState: "active", Result: "success" }));
  const made = manager([...running, oom(3 * GB, 3 * GB)]);
  const told: string[] = [];
  const words = await stoppedWords(made.control, { name: "sw", scope: SCOPE, leasedBytes: GB }, async (figures) => {
    told.push(`${figures.peakBytes} ${figures.capBytes} after ${made.calls.filter(([verb]) => verb === "reset-failed").length} resets`);
    return null;
  });
  assert.match(words, /grew past 3\.0 GB/);
  assert.deepEqual(told, [`${3 * GB} ${3 * GB} after 0 resets`]);
  assert.deepEqual(made.calls.at(-1), ["reset-failed", SCOPE]);
});

test("HEY-467: a refused reset-failed is tried once more", async () => {
  const made = manager([oom(3 * GB, 3 * GB)], "reset-failed");
  await stoppedWords(made.control, { name: "sw", scope: SCOPE, leasedBytes: GB });
  assert.equal(made.calls.filter(([verb]) => verb === "reset-failed").length, 2);
});

test("HEY-467: a stop says what the next run is given, whether this run named memory, and when the host can give no more", async () => {
  const words = async (next: NextAllowed, named: Pick<Capped, "isMemoryNamed">) =>
    stoppedWords(manager([oom(3 * GB, 3 * GB)]).control, { name: "sw", scope: SCOPE, leasedBytes: GB, ...named }, async () => next);
  const stopped = "budget: sw was stopped: it grew past 3.0 GB (1.0 GB leased and 2.0 GB of headroom). ";
  assert.equal(await words({ nextBytes: 3.6 * GB, isMost: false }, {}), `${stopped}Run it again without --memory: the next try is given 3.6 GB and stopped past 5.6 GB. If that is more than it should take, find what grows`);
  assert.equal(await words({ nextBytes: 3.6 * GB, isMost: false }, { isMemoryNamed: true }), `${stopped}The next try without --memory is given 3.6 GB and stopped past 5.6 GB; a --memory you name is kept as it is`);
  assert.equal(await words({ nextBytes: 24 * GB, isMost: true }, {}), `${stopped}The host can give it no more than 24.0 GB: find what grows, or start fewer jobs`);
});

test("HEY-560: a command whose limit is what it booked is told so, and what its next try is stopped past", async () => {
  const made = manager([oom(6 * GB, 6 * GB)]);
  const words = await stoppedWords(made.control, { name: "sw", scope: SCOPE, leasedBytes: 6 * GB, isLimitBooked: true }, async () => ({ nextBytes: 7 * GB, isMost: false, isLimitBooked: true }));
  assert.equal(words, "budget: sw was stopped: it grew past 6.0 GB, what it booked. Run it again without --memory: the next try is given 7.0 GB and stopped past 7.0 GB. If that is more than it should take, find what grows");
});
