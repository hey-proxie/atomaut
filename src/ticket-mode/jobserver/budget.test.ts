// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the budget is pure
/** HEY-143: a calm host gives all that is free, a busy one a fair share, one under pressure nothing, and an unreadable one a local estimate */
import assert from "node:assert/strict";
import { test } from "node:test";
import { GB, hostSample } from "../host-pressure/samples.test.support.ts";
import type { PressureState } from "../host-pressure/state.ts";
import { budgetFor, type Look, neverFits, waitReason } from "./budget.ts";
import type { Lease } from "./ledger.ts";

const CALM: PressureState = { state: "calm", why: "nothing is stalling", quiet: 0 };
const BUSY: PressureState = { state: "busy", why: "load 20.0 past 16 cores", quiet: 0 };
const PRESSED: PressureState = { state: "pressure", why: "memory some 12.0%", quiet: 0 };
const ME = { unit: "agent-org-run-HEY_1", pid: 1 };

const lease = (unit: string, jobs: number, memoryBytes: number = 0): Lease => ({ id: unit, unit, name: "n", jobs, memoryBytes, pid: 2, at: 0, baselineBytes: 0 });
const look = (over: Partial<Look> = {}): Look => ({ sample: hostSample(), state: CALM, ledger: [], runs: 1, ...over });

test("HEY-143: a quiet host with an empty ledger gives at least all cores but one and 90% of MemAvailable", () => {
  const budget = budgetFor(ME, look());
  assert.equal(budget.state, "calm");
  assert.ok(budget.jobs >= 15, String(budget.jobs));
  assert.ok(budget.memoryBytes >= 0.9 * 24 * GB);
  assert.match(budget.reason, /all that is free \(15 of 16 cores, 24\.0 GB\)/);
});

test("HEY-143: a busy host gives a fair share among the holders", () => {
  const ledger = [lease("agent-org-run-HEY_2", 3, 2 * GB), lease("agent-org-run-HEY_3", 1, 2 * GB)];
  const budget = budgetFor(ME, look({ state: BUSY, ledger, runs: 3 }));
  assert.deepEqual([budget.jobs, budget.memoryBytes, budget.state], [3, Math.floor((20 * GB) / 3), "busy"]);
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
  assert.equal(waitReason(ME, { jobs: 5, memoryBytes: 4 * GB }, taken), null);
  assert.equal(waitReason(ME, { jobs: 6, memoryBytes: GB }, taken), "waits for CPU: asks for 6 jobs, 5 free");
  assert.equal(waitReason(ME, { jobs: 1, memoryBytes: 5 * GB }, taken), "waits for memory: needs about 5.0 GB, 4.0 GB free");
  assert.equal(waitReason(ME, { jobs: 1, memoryBytes: 0 }, look({ state: PRESSED })), "waits while the host is under pressure (memory some 12.0%)");
});

test("HEY-143: a caller that holds no lease may always take one job", () => {
  const full = look({ ledger: [lease("agent-org-run-HEY_2", 16)] });
  assert.equal(waitReason(ME, { jobs: 1, memoryBytes: 0 }, full), null);
  assert.equal(waitReason({ unit: "agent-org-run-HEY_2", pid: 2 }, { jobs: 1, memoryBytes: 0 }, full), "waits for CPU: asks for 1 jobs, 0 free");
});

test("HEY-143: what the host could never give is refused outright", () => {
  const shell = { unit: null, pid: 1 };
  assert.equal(neverFits(shell, { jobs: 17, memoryBytes: 0 }, hostSample()), "asks for 17 jobs, and the host has 16 cores");
  assert.equal(neverFits(shell, { jobs: 1, memoryBytes: 33 * GB }, hostSample()), "asks for 33.0 GB, and the host has 32.0 GB");
  assert.equal(neverFits(shell, { jobs: 16, memoryBytes: 32 * GB }, hostSample()), null);
  assert.equal(neverFits(ME, { jobs: 16, memoryBytes: 0 }, hostSample()), "asks for 16 jobs, and a run can be given at most 15: the host has 16 cores and the run holds one");
  assert.equal(neverFits(ME, { jobs: 15, memoryBytes: 0 }, hostSample()), null);
  assert.equal(neverFits(ME, { jobs: 1, memoryBytes: 0 }, hostSample({ cores: 1 })), null);
});
