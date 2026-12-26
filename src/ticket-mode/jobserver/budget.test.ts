// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the budget is pure
/** HEY-143: a calm host gives all that is free, a busy one a fair share, one under pressure nothing, and an unreadable one a local estimate */
import assert from "node:assert/strict";
import { test } from "node:test";
import { FLOOR, GB, hostSample } from "../host-pressure/samples.test.support.ts";
import type { PressureState } from "../host-pressure/state.types.ts";
import { budgetFor, neverFits, reserveOf, waitReason } from "./budget.ts";
import type { Look } from "./index.types.ts";
import type { Lease } from "./index.types.ts";

const CALM: PressureState = { state: "calm", why: "nothing is stalling", quiet: 0 };
const BUSY: PressureState = { state: "busy", why: "load 20.0 past 16 cores", quiet: 0 };
const PRESSED: PressureState = { state: "pressure", why: "memory some 12.0%", quiet: 0 };
const ME = { unit: "agent-org-run-HEY_1", pid: 1 };

const lease = (unit: string, jobs: number, memoryBytes: number = 0): Lease => ({ id: unit, unit, name: "n", jobs, memoryBytes, pid: 2, at: 0, baselineBytes: 0 });
const look = (over: Partial<Look> = {}): Look => ({ sample: hostSample(), state: CALM, ledger: [], runCores: 1, ...over });

test("HEY-143: a quiet host with an empty ledger gives at least all cores but one and the reserve, and 90% of MemAvailable less it", () => {
  const budget = budgetFor(ME, look());
  const reserve = reserveOf(hostSample());
  assert.equal(budget.state, "calm");
  assert.ok(budget.jobs >= 16 - 1 - reserve.tokens, String(budget.jobs));
  assert.ok(budget.memoryBytes >= 0.9 * 24 * GB - reserve.memoryBytes);
});

test("HEY-156: a calm host's budget leaves the reserve: 13 of 16 cores and 22 GB, and says so", () => {
  const budget = budgetFor(ME, look());
  assert.deepEqual([budget.jobs, budget.memoryBytes], [13, 22 * GB]);
  assert.equal(budget.reason, "calm: all that is free but 2 cores and 2.0 GB kept for short work (13 of 16 cores, 22.0 GB)");
});

test("HEY-156: small hosts keep a smaller reserve, and a host too small for one keeps none and says nothing of it", () => {
  const host = (cores: number, totalGb: number) => reserveOf({ cores, totalBytes: totalGb * GB });
  assert.deepEqual(host(16, 32), { tokens: 2, memoryBytes: 2 * GB });
  assert.deepEqual(host(4, 32), { tokens: 1, memoryBytes: 2 * GB });
  assert.deepEqual(host(2, 8), { tokens: 0, memoryBytes: Math.floor(0.8 * GB) });
  const tiny = look({ sample: hostSample({ cores: 2, totalBytes: 0, availableBytes: 0 }) });
  assert.match(budgetFor(ME, tiny).reason, /^calm: all that is free \(/);
});

test("HEY-156: a lease cannot take the reserve, and a caller that holds nothing may still take one job", () => {
  const taken = look({ ledger: [lease("agent-org-run-HEY_1", 11, 20 * GB)] });
  assert.equal(waitReason(ME, { jobs: 2, memoryBytes: 2 * GB }, taken), null);
  assert.equal(waitReason(ME, { jobs: 3, memoryBytes: GB }, taken), "waits for CPU: asks for 3 jobs, 2 free");
  assert.equal(waitReason(ME, { jobs: 1, memoryBytes: 3 * GB }, taken), "waits for memory: needs about 3.0 GB, 2.0 GB free");
  const full = look({ ledger: [lease("agent-org-run-HEY_2", 13)] });
  assert.equal(waitReason(ME, { jobs: 1, memoryBytes: 0 }, full), null);
  assert.equal(waitReason({ unit: "agent-org-run-HEY_2", pid: 2 }, { jobs: 1, memoryBytes: 0 }, full), "waits for CPU: asks for 1 jobs, 0 free");
});

test("HEY-143: a busy host gives a fair share among the holders", () => {
  const ledger = [lease("agent-org-run-HEY_2", 3, 2 * GB), lease("agent-org-run-HEY_3", 1, 2 * GB)];
  const budget = budgetFor(ME, look({ state: BUSY, ledger, runCores: 3 }));
  assert.deepEqual([budget.jobs, budget.memoryBytes, budget.state], [2, Math.floor((18 * GB) / 3), "busy"]);
  assert.match(budget.reason, /busy \(load 20\.0 past 16 cores\): a fair share of what is free, among 3/);
});

test("HEY-143: a full host that is not under pressure still gives one job", () => {
  const full = look({ ledger: [lease("agent-org-run-HEY_2", 16)] });
  assert.equal(budgetFor(ME, full).jobs, 1);
  assert.equal(budgetFor(ME, { ...full, state: BUSY }).jobs, 1);
});

test("HEY-143: under pressure nothing is given, and the reason says why", () => {
  const budget = budgetFor(ME, look({ state: PRESSED }));
  assert.deepEqual([budget.jobs, budget.memoryBytes, budget.state], [0, 0, "pressure"]);
  assert.match(budget.reason, /memory some 12\.0%.*start no new batch/);
});

test("HEY-143: a host with no pressure figures gives a local estimate of its cores and free memory, and holds nothing back", () => {
  const unread = look({ sample: { at: 0, unavailable: "no PSI", cores: 8, freeBytes: 3 * GB }, state: null, ledger: [lease("agent-org-run-HEY_2", 8)] });
  assert.deepEqual(budgetFor(ME, unread), { jobs: 8, memoryBytes: 3 * GB, state: null, reason: "no pressure figures on this host: local estimate" });
  assert.equal(waitReason(ME, { jobs: 99, memoryBytes: 99 * GB }, unread), null);
  assert.equal(neverFits(ME, { jobs: 99, memoryBytes: 0 }, unread.sample), null);
});

test("HEY-143: a request waits for pressure, then CPU, then memory", () => {
  const taken = look({ ledger: [lease("agent-org-run-HEY_1", 10, 20 * GB)] });
  assert.equal(waitReason(ME, { jobs: 3, memoryBytes: 2 * GB }, taken), null);
  assert.equal(waitReason(ME, { jobs: 4, memoryBytes: GB }, taken), "waits for CPU: asks for 4 jobs, 3 free");
  assert.equal(waitReason(ME, { jobs: 1, memoryBytes: 3 * GB }, taken), "waits for memory: needs about 3.0 GB, 2.0 GB free");
  assert.equal(waitReason(ME, { jobs: 1, memoryBytes: 0 }, look({ state: PRESSED })), "waits while the host is under pressure (memory some 12.0%)");
});

test("HEY-143: a caller that holds no lease may always take one job", () => {
  const full = look({ ledger: [lease("agent-org-run-HEY_2", 13)] });
  assert.equal(waitReason(ME, { jobs: 1, memoryBytes: 0 }, full), null);
  assert.equal(waitReason({ unit: "agent-org-run-HEY_2", pid: 2 }, { jobs: 1, memoryBytes: 0 }, full), "waits for CPU: asks for 1 jobs, 0 free");
});

test("HEY-143: what the host could never give is refused outright", () => {
  const shell = { unit: null, pid: 1 };
  assert.equal(neverFits(shell, { jobs: 17, memoryBytes: 0 }, hostSample({ cores: 1 })), "asks for 17 jobs, and the host has 1 cores");
  assert.equal(neverFits(shell, { jobs: 1, memoryBytes: 33 * GB }, hostSample()), "asks for 33.0 GB, and the host has 32.0 GB");
  assert.equal(neverFits(ME, { jobs: 1, memoryBytes: 0 }, hostSample({ cores: 1 })), null);
});

test("HEY-156: what could never be given beside the reserve is refused outright, and the reason names the reserve", () => {
  const shell = { unit: null, pid: 1 };
  assert.equal(neverFits(ME, { jobs: 14, memoryBytes: 0 }, hostSample()), "asks for 14 jobs, and a run can be given at most 13: the host has 16 cores and the run holds one, and 2 are kept for short work");
  assert.equal(neverFits(ME, { jobs: 13, memoryBytes: 0 }, hostSample()), null);
  assert.equal(neverFits(shell, { jobs: 15, memoryBytes: 0 }, hostSample()), "asks for 15 jobs, and a shell can be given at most 14: the host has 16 cores and 2 are kept for short work");
  assert.equal(neverFits(shell, { jobs: 14, memoryBytes: 26 * GB }, hostSample()), null);
  assert.equal(neverFits(shell, { jobs: 1, memoryBytes: 31 * GB }, hostSample()), "asks for 31.0 GB, and at most 26.0 GB can be given: the host has 32.0 GB, keeps 4.0 GB free and keeps 2.0 GB for short work");
});

test("HEY-156: a busy host's sole sharer is left the reserve too, so what its budget names is what a lease may take", () => {
  const sole = look({ state: BUSY, runCores: 1 });
  const budget = budgetFor(ME, sole);
  assert.deepEqual([budget.jobs, budget.memoryBytes], [13, 22 * GB]);
  assert.equal(waitReason(ME, { jobs: budget.jobs, memoryBytes: budget.memoryBytes }, sole), null);
});

test("HEY-156: a calm host with little memory left is still given some, never a lease of nothing", () => {
  const scarce = look({ sample: hostSample({ availableBytes: 1.5 * GB + FLOOR }) });
  const budget = budgetFor(ME, scarce);
  assert.equal(budget.memoryBytes, 0.75 * GB);
  assert.equal(waitReason(ME, { jobs: 1, memoryBytes: budget.memoryBytes }, scarce), null);
});

test("HEY-249: a host under its floor gives nothing and holds every request, a caller that holds nothing included, and keeps the judged state", () => {
  const short = look({ sample: hostSample({ availableBytes: 3 * GB }) });
  const reason = "waits for memory: the host has 3.0 GB available and keeps 4.0 GB free";
  assert.deepEqual(budgetFor(ME, short), { jobs: 0, memoryBytes: 0, state: "calm", reason, short: true });
  assert.equal(waitReason(ME, { jobs: 1, memoryBytes: 0 }, short), reason);
});

test("HEY-249: what could never be given counts the ordinary floor, not the one full swap raises", () => {
  const full = hostSample({ swapFreeBytes: 0 });
  assert.equal(neverFits(ME, { jobs: 1, memoryBytes: 26 * GB }, full), null);
  assert.equal(neverFits(ME, { jobs: 1, memoryBytes: 27 * GB }, full), "asks for 27.0 GB, and at most 26.0 GB can be given: the host has 32.0 GB, keeps 4.0 GB free and keeps 2.0 GB for short work");
});
