/** HEY-541: the arithmetic of the cores a command did not name going back */
import assert from "node:assert/strict";
import { test } from "node:test";
import { GB, hostSample, scopeSample } from "../host-pressure/samples.test.support.ts";
import type { HostSample } from "../host-pressure/sample.types.ts";
import { UNIT_A } from "./desk.test.support.ts";
import { idleCoresWords, idleLeases, IDLE_WINDOW_MS, keptCores, watchedUse } from "./idle-cores.ts";
import type { Hosted } from "./idle-cores.test.types.ts";
import type { Lease } from "./index.types.ts";

const SCOPE = "agent-org-run-HEY_1-cmd-1.scope";
const STEP_MS = 40_000;

const fixed = (over: Partial<Lease> = {}): Lease => ({ id: "lease-1", unit: UNIT_A, name: "py-tests", jobs: 12, memoryBytes: 12 * GB, pid: 1, at: 0, scope: SCOPE, baselineBytes: 0, ...over });

const host = ({ over = {}, ...scope }: Hosted = {}): HostSample => hostSample({ inUse: 0.1, scopes: [scopeSample({ unit: UNIT_A, scope: SCOPE, bytes: GB, cores: 1, ...scope })], ...over });

/** `lease` after a look at `sample` at the time `now`. */
const look = (lease: Lease, sample: HostSample, now: number): Lease => watchedUse({ sample, ledger: [lease], now, log: () => {} })[0]!;

/** `lease` after a whole window at `sample`. */
const windowed = (lease: Lease, sample: HostSample): Lease => look(look(lease, sample, 0), sample, IDLE_WINDOW_MS);

/** The `ledger` after a whole window at `sample`. */
function ledgerWindowed(ledger: Lease[], sample: HostSample): Lease[] {
  const seen = watchedUse({ sample, ledger, now: 0, log: () => {} });
  return watchedUse({ sample, ledger: seen, now: IDLE_WINDOW_MS, log: () => {} });
}

test("HEY-541: a lease keeps its use and a margin of 1 core or half, not rounding up a quarter of a core", () => {
  assert.deepEqual([0, 0.53, 1, 1.25, 1.3, 1.75, 2.25, 4].map(keptCores), [1, 2, 2, 2, 3, 3, 4, 6]);
});

test("HEY-541: one-process, elastic and break-check leases, and those with no scope of their own, are not watched", () => {
  const left: Partial<Lease>[] = [{ single: true }, { elastic: { startedJobs: 12, perJobBytes: GB } }, { name: "break-check" }, { scope: undefined }];
  for (const over of left) assert.deepEqual(windowed(fixed(over), host()), fixed(over), JSON.stringify(over));
});

test("HEY-541: a lease gives back no more than the cores that stand idle, and none when that is not known", () => {
  assert.equal(windowed(fixed(), host({ over: { inUse: 0.75 } })).elastic?.most, 8);
  assert.equal(windowed(fixed(), host({ over: { inUse: undefined } })).elastic, undefined);
});

test("HEY-541: two leases that give back at one look share the cores that stand idle", () => {
  const second = "agent-org-run-HEY_1-cmd-2.scope";
  const sample = hostSample({ inUse: 0.25, scopes: [SCOPE, second].map((scope) => scopeSample({ unit: UNIT_A, scope, bytes: GB, cores: 1 })) });
  const ledger = [fixed({ jobs: 8 }), fixed({ id: "lease-2", jobs: 8, scope: second })];
  assert.deepEqual(ledgerWindowed(ledger, sample).map((lease) => lease.elastic?.most), [2, 2]);
  const busier = hostSample({ inUse: 0.5, scopes: sample.scopes });
  assert.deepEqual(ledgerWindowed(ledger, busier).map((lease) => lease.elastic?.most), [2, 6]);
});

test("HEY-541: the most used in the window counts, not the last figure", () => {
  const busy = look(fixed(), host({ cores: 4 }), 0);
  assert.equal(look(busy, host(), IDLE_WINDOW_MS).elastic?.most, 6);
});

test("HEY-541: a window begins again when the lease is parked, when its scope has no figure and when it changes size", () => {
  const seen = look(fixed(), host(), 0);
  const interrupted = [look({ ...seen, parked: { jobs: 12, memoryBytes: GB } }, host(), 1000), look(seen, host({ cores: undefined }), 1000), look({ ...seen, jobs: 11 }, host(), 1000)];
  for (const lease of interrupted) assert.equal(look({ ...lease, parked: undefined }, host(), IDLE_WINDOW_MS).elastic, undefined);
  assert.equal(look(seen, host(), IDLE_WINDOW_MS).elastic?.most, 2);
});

test("HEY-541: a lease whose command made a scope of its own is left alone, and has all it gave back again", () => {
  const part = scopeSample({ unit: UNIT_A, scope: "agent-org-run-HEY_1-cmd-12-break-check.scope", bytes: GB, cores: 4 });
  const { scopes } = host();
  const withPart = host({ over: { scopes: [...scopes, part] } });
  assert.equal(windowed(fixed(), withPart).elastic, undefined);
  const gave = windowed(fixed(), host());
  const shrunk = { ...gave, jobs: 2 };
  const restored = look(shrunk, withPart, IDLE_WINDOW_MS + 1);
  assert.deepEqual([restored.jobs, restored.elastic?.most], [12, 12]);
  assert.deepEqual(idleLeases([{ ...restored, jobs: 2 }]), []);
  const parked = { ...shrunk, jobs: 0, parked: { jobs: 2, memoryBytes: GB } };
  assert.deepEqual(look(parked, withPart, IDLE_WINDOW_MS + 1), parked);
  assert.equal(look(restored, host(), 2 * IDLE_WINDOW_MS).elastic?.most, 12);
});

/** The lease from 12 cores after a look every 40 s at each of `series`, noting what it held at each, its size following what it may use. */
function replayed(series: readonly number[]): number[] {
  let lease = fixed();
  return series.map((cores, index) => {
    lease = look(lease, host({ cores }), index * STEP_MS);
    lease = { ...lease, jobs: Math.min(lease.jobs, lease.elastic?.most ?? lease.jobs) };
    return lease.jobs;
  });
}

test("HEY-541: replayed over recorded runs, a lease never holds less than its command then uses, and one that uses 1 core ends at 2", () => {
  for (const series of [[5, 7, 5, 0, 0, 6, 6, 3, 3, 2, 5, 3, 0], [7, 6, 3, 3, 5, 8, 7, 2, 2]]) {
    const held = replayed(series);
    assert.ok(series.every((cores, index) => cores <= held[index]!), `${series} held ${held}`);
  }
  assert.equal(replayed([1, 1, 1, 1, 1, 1, 1, 1]).at(-1), 2);
});

test("HEY-541: what is said of a lease that gave cores back goes when it has them all again", () => {
  const gave = { ...windowed(fixed({ unit: "agent-org-run-A11_1084" }), host({ cores: 0.9 })), jobs: 2 };
  assert.deepEqual(idleLeases([gave]).map(idleCoresWords), ["py-tests (A11-1084) gave back 10 of its 12 cores: it used at most 0.9 in 3 min and named no --jobs"]);
  assert.deepEqual(idleLeases([{ ...gave, jobs: 12 }]), []);
  assert.deepEqual(idleLeases([{ ...gave, parked: { jobs: 2, memoryBytes: GB }, jobs: 0 }]), []);
});

test("HEY-541: a lease that named its cores is said to be mostly idle when half of them or fewer would do", () => {
  const named = fixed({ name: "replay", unit: "agent-org-run-A11_1071", asked: 12 });
  const words = (cores: number): string[] => {
    const seen = windowed(named, host({ cores }));
    return idleLeases([seen]).map(idleCoresWords);
  };
  assert.deepEqual(words(1.1), ["replay (A11-1071) named --jobs=12 and keeps them, but used at most 1.1 in 3 min"]);
  assert.equal(words(4).length, 1);
  assert.deepEqual(words(4.2), []);
  const early = look(named, host(), 0);
  assert.deepEqual(idleLeases([early]), []);
});
