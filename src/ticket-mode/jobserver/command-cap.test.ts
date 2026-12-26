// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- systemctl is made up; no unit of this host is read or changed
/** HEY-294: what a command's memory cap is, when it rises, and what a stopped command is told */
import assert from "node:assert/strict";
import { test } from "node:test";
import { capArguments, capOf, raiseCap, scopeEnd, stoppedWords } from "./command-cap.ts";
import type { UnitControl } from "./index.types.ts";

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
      const unit = left.length > 1 ? left.shift()! : left[0]!;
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

test("HEY-294: a kill that was not for memory, or a scope that cannot be read, adds nothing", async () => {
  const killed = manager([{ ActiveState: "inactive", Result: "success", MemoryPeak: "1", MemoryMax: "2" }]);
  assert.equal(await stoppedWords(killed.control, { name: "probe", scope: SCOPE, leasedBytes: GB }), null);
  assert.deepEqual(killed.calls.map(([verb]) => verb), ["show"]);
  assert.equal(await stoppedWords(manager([], "show").control, { name: "probe", scope: SCOPE, leasedBytes: GB }), null);
  const { control } = manager([oom(NaN, 12 * GB)]);
  assert.equal(await stoppedWords(control, { name: "probe", scope: SCOPE, leasedBytes: GB }), null);
});

test("HEY-294: a scope that has not settled is read again, for 2 seconds and no longer", async () => {
  const settling = manager([{ ActiveState: "active", Result: "success" }, oom(3 * GB, 3 * GB)]);
  assert.match((await stoppedWords(settling.control, { name: "probe", scope: SCOPE, leasedBytes: GB }))!, /grew past 3\.0 GB/);
  assert.deepEqual(settling.pauses, [100]);
  const stuck = manager([{ ActiveState: "active", Result: "success" }]);
  assert.equal(await stoppedWords(stuck.control, { name: "probe", scope: SCOPE, leasedBytes: GB }), null);
  assert.equal(stuck.pauses.reduce((total, ms) => total + ms, 0), 2000);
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
