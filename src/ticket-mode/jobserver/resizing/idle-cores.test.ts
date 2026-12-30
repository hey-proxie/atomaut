/** HEY-541: the arithmetic of the cores a command did not name going back */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import type { HostSample, ScopeSample } from "../../host-pressure/sample.types.ts";
import { GB, hostSample, scopeSample } from "../../host-pressure/samples.test.support.ts";
import { UNIT_A } from "../desk.test.support.ts";
import type { Lease } from "../index.types.ts";
import type { Hosted } from "./idle-cores.test.types.ts";
import { IDLE_WINDOW_MS, idleCoresWords, idleLeases, keptCores, watchedUse } from "./idle-cores.ts";

const SCOPE = "agent-org-run-HEY_1-cmd-1.scope";
const STEP_MS = 40_000;

const fixed = (over: Partial<Lease> = {}): Lease => ({ id: "lease-1", unit: UNIT_A, name: "py-tests", jobs: 12, memoryBytes: 12 * GB, pid: 1, at: 0, scope: SCOPE, baselineBytes: 0, ...over });

const host = ({ over = {}, ...scope }: Hosted = {}): HostSample => hostSample({ inUse: 0.1, scopes: [scopeSample({ unit: UNIT_A, scope: SCOPE, bytes: GB, cores: 1, ...scope })], ...over });

/** `lease` after a look at `sample` at the time `now`. */
const look = (lease: Lease, sample: HostSample, now: number): Lease => watchedUse({ sample, ledger: [lease], now, log: () => {} })[0];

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
  assert.deepEqual(look(parked, withPart, IDLE_WINDOW_MS + 1), { ...parked, coresUsed: { ...parked.coresUsed, hasParts: true } });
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
    assert.ok(series.every((cores, index) => cores <= held[index]), `${series} held ${held}`);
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

test("HEY-541: a host that cannot be read changes no lease", () => {
  const ledger = [fixed()];
  assert.deepEqual(watchedUse({ sample: { unavailable: "no /proc" }, ledger, now: 0, log: () => {} }), ledger);
});

test("HEY-541: a look with no figure for the scope forgets the window under way and keeps the rest of the record", () => {
  const unfigured = host({ cores: undefined });
  assert.deepEqual(look(fixed(), unfigured, 0), fixed());
  const seen = look(fixed(), host(), 0);
  assert.deepEqual(look(seen, unfigured, 1000), { ...seen, coresUsed: { jobs: 12, since: undefined, most: undefined } });
});

test("HEY-541: a fixed lease that gives back keeps what it was: its jobs as what it started with, its workers and the most it has held", () => {
  const gave = windowed(fixed(), host());
  assert.deepEqual(gave.elastic, { startedJobs: 12, perJobBytes: GB, workers: 12, most: 2 });
  assert.equal(gave.mostJobs, 12);
  assert.deepEqual(gave.coresUsed, { jobs: 12, since: IDLE_WINDOW_MS, most: 1, last: 1, gaveBack: { of: 12, used: 1 }, wasFixed: true });
});

test("HEY-541: a wide lease that gives back keeps what it started with and the most it held, and is not marked as fixed", () => {
  const wide = fixed({ mostJobs: 14, elastic: { startedJobs: 1, perJobBytes: GB, workers: 14, most: 14 } });
  const gave = windowed(wide, host());
  assert.deepEqual([gave.elastic, gave.mostJobs, gave.coresUsed?.wasFixed], [{ startedJobs: 1, perJobBytes: GB, workers: 14, most: 2 }, 14, undefined]);
});

test("HEY-541: one idle core is given back, and a second give-back still counts from what the lease first held", () => {
  const first = windowed(fixed(), host({ over: { inUse: 0.93 } }));
  assert.equal(first.elastic?.most, 11);
  const shrunk = look({ ...first, jobs: 11 }, host(), IDLE_WINDOW_MS + 1000);
  const second = look(shrunk, host(), 2 * IDLE_WINDOW_MS + 1000);
  assert.deepEqual([second.elastic?.most, second.coresUsed?.gaveBack], [2, { of: 12, used: 1 }]);
});

test("HEY-541: what was given back is remembered while the lease holds less than that, and forgotten once it has it all", () => {
  const gave = { ...windowed(fixed(), host()), jobs: 2 };
  const shrunk = look(gave, host(), IDLE_WINDOW_MS + 1000);
  assert.deepEqual(shrunk.coresUsed, { jobs: 2, resizedAt: IDLE_WINDOW_MS + 1000, since: IDLE_WINDOW_MS + 1000, most: 1, gaveBack: { of: 12, used: 1 }, wasFixed: true });
  const kept = look(shrunk, host(), IDLE_WINDOW_MS + 2000);
  assert.deepEqual(kept.coresUsed?.gaveBack, { of: 12, used: 1 });
  assert.equal(look({ ...kept, jobs: 12 }, host(), IDLE_WINDOW_MS + 3000).coresUsed?.gaveBack, undefined);
});

test("HEY-541: a whole window of a lease that named its cores keeps the most of it and begins the next", () => {
  const seen = look(fixed({ asked: 12 }), host({ cores: 1 }), 0);
  assert.deepEqual(look(seen, host({ cores: 0.5 }), IDLE_WINDOW_MS).coresUsed, { jobs: 12, since: IDLE_WINDOW_MS, most: 0.5, last: 1 });
});

/** A host where the scope of the lease is busy on 2 cores, with `over` for what its scopes are. */
const busy = (over: Partial<ScopeSample> = {}): HostSample => host({ cores: 2, ...over });

/** The lease that gave back, at 2 cores since `resizedAt`. */
const shrunkSince = (resizedAt: number): Lease => ({ ...windowed(fixed(), host()), jobs: 2, coresUsed: { jobs: 2, resizedAt, gaveBack: { of: 12, used: 1 }, wasFixed: true } });

test("HEY-541: a lease grows 30 s after its size changed, with its window begun anew", () => {
  assert.equal(look(shrunkSince(1000), busy(), 30_999).elastic?.most, 2);
  const windowUnderWay = shrunkSince(1000);
  const grown = look({ ...windowUnderWay, coresUsed: { ...present(windowUnderWay.coresUsed, "the cores used in the window underway"), since: 2000, most: 5 } }, busy(), 31_000);
  assert.equal(grown.elastic?.most, 4);
  assert.deepEqual(grown.coresUsed, { jobs: 2, resizedAt: 1000, since: 31_000, most: 2, gaveBack: { of: 12, used: 1 }, wasFixed: true });
});

test("HEY-541: another scope that its quota stops does not make a lease grow", () => {
  const other = scopeSample({ unit: UNIT_A, scope: "agent-org-run-HEY_1-cmd-9.scope", bytes: GB, throttledShare: 1 });
  const { scopes } = host({ cores: 0.5 });
  assert.equal(look(shrunkSince(0), host({ over: { scopes: [...scopes, other] } }), 60_000).elastic?.most, 2);
});

test("HEY-541: a busy lease that already may use all its workers is not said to grow", () => {
  const lines: string[] = [];
  const wide = fixed({ elastic: { startedJobs: 12, perJobBytes: GB, workers: 12, most: 12 } });
  watchedUse({ sample: busy({ cores: 12 }), ledger: [wide], now: 0, log: (line) => {
    lines.push(line);
  } });
  assert.deepEqual(lines, []);
});

test("HEY-541: a lease that keeps its cores uses none of what stands idle", () => {
  const second = "agent-org-run-HEY_1-cmd-2.scope";
  const scopes = [scopeSample({ unit: UNIT_A, scope: SCOPE, bytes: GB, cores: 12 }), scopeSample({ unit: UNIT_A, scope: second, bytes: GB, cores: 1 })];
  const ledger = [fixed(), fixed({ id: "lease-2", scope: second })];
  assert.equal(ledgerWindowed(ledger, hostSample({ inUse: 0.37, scopes }))[1].elastic?.most, 2);
});

test("HEY-541: once its command made scopes of its own, a lease stays left alone though they are gone, with nothing else of it changed", () => {
  const part = scopeSample({ unit: UNIT_A, scope: "agent-org-run-HEY_1-cmd-12-break-check.scope", bytes: GB, cores: 4 });
  const { scopes } = host();
  const withPart = host({ over: { scopes: [...scopes, part] } });
  assert.deepEqual(look(fixed(), withPart, 0), { ...fixed(), coresUsed: { jobs: 12, hasParts: true } });
  const shrunk = { ...windowed(fixed(), host()), jobs: 2 };
  const restored = look(shrunk, withPart, IDLE_WINDOW_MS + 1);
  assert.deepEqual(restored, { ...shrunk, jobs: 12, elastic: { ...present(shrunk.elastic, "the elastic part of the shrunk lease"), most: 12 }, coresUsed: { jobs: 2, hasParts: true, wasFixed: true } });
  assert.equal(windowed(restored, host()).elastic?.most, 12);
});

test("HEY-541: a lease never looked at is not listed, and one of a service is named by it", () => {
  assert.deepEqual(idleLeases([fixed()]), []);
  const gave = { ...windowed(fixed({ unit: null, service: "x.service" }), host()), jobs: 2 };
  assert.deepEqual(idleLeases([gave]).map(idleCoresWords), ["py-tests (x.service) gave back 10 of its 12 cores: it used at most 1 in 3 min and named no --jobs"]);
  assert.equal(idleLeases([gave])[0].service, "x.service");
});

test("HEY-541: a wide lease that gave nothing back keeps its size once its command made scopes of its own", () => {
  const part = scopeSample({ unit: UNIT_A, scope: "agent-org-run-HEY_1-cmd-12-break-check.scope", bytes: GB, cores: 4 });
  const wide = fixed({ elastic: { startedJobs: 1, perJobBytes: GB, workers: 14, most: 12 } });
  const left = look(wide, host({ over: { scopes: [...host().scopes, part] } }), 0);
  assert.deepEqual([left.jobs, left.elastic?.most], [12, 14]);
});

test("HEY-576: a lease that came back on fewer cores, and whose command then made a scope of its own, has all it had again, and keeps it at the next look", () => {
  const part = scopeSample({ unit: UNIT_A, scope: "agent-org-run-HEY_1-cmd-12-break-check.scope", bytes: GB, cores: 4 });
  const withPart = host({ over: { scopes: [...host().scopes, part] } });
  const resumed = fixed({ jobs: 6, suite: 3, elastic: { startedJobs: 3, perJobBytes: GB, workers: 12, most: 12, least: 3 }, coresUsed: { jobs: 6, wasFixed: true } });
  const restored = look(resumed, withPart, 0);
  assert.deepEqual([restored.jobs, restored.elastic?.startedJobs, restored.elastic?.most], [12, 12, 12]);
  assert.equal(look(restored, withPart, 1000).jobs, 12);
  const beganWide = fixed({ elastic: { startedJobs: 1, perJobBytes: GB, workers: 14, most: 12 } });
  assert.equal(look(beganWide, withPart, 0).elastic?.startedJobs, 1);
  const unseen = fixed({ jobs: 0, parked: { jobs: 12, memoryBytes: GB } });
  assert.deepEqual(look(unseen, withPart, 0).coresUsed, { jobs: 0, hasParts: true });
});

test("HEY-581: a lease booked at what was learnt grows when it is busy, to the cores it would have had and no further", () => {
  const booked = fixed({ jobs: 4, elastic: { startedJobs: 11, perJobBytes: GB, workers: 11, most: 4 }, learnt: { had: 11, used: 2.6, runs: 5 }, coresUsed: { jobs: 4, wasFixed: true } });
  const held = busyLooks(booked, 4);
  assert.deepEqual(held, [8, 8, 11, 11]);
});

/** What `booked` holds after each of `count` looks 40 s apart at which its scope uses all it holds. */
function busyLooks(booked: Lease, count: number): number[] {
  let lease = booked;
  return Array.from({ length: count }, (_, step) => {
    lease = look(lease, host({ cores: lease.jobs }), step * STEP_MS);
    lease = { ...lease, jobs: Math.min(11, lease.elastic?.most ?? lease.jobs) };
    return lease.jobs;
  });
}

/** The host of {@link host}, made `over` as it says, with `treeCores` for the lease. */
const elsewhere = (treeCores: number | "unseen", over: Hosted = {}): HostSample => ({ ...host(over), treeCores: { "lease-1": treeCores } });

test("HEY-603: the cores a lease's tree uses outside its scope are kept with its scope's", () => {
  assert.equal(windowed(fixed(), elsewhere(5)).elastic?.most, 9);
});

test("HEY-603: a look whose use cannot be told takes no cores and begins the window again", () => {
  const seen = look(fixed(), host(), 0);
  const unseen = look(seen, elsewhere("unseen"), 1000);
  assert.deepEqual(unseen.coresUsed, { jobs: 12, since: undefined, most: undefined });
  assert.equal(look(unseen, host(), IDLE_WINDOW_MS).elastic, undefined);
  assert.equal(windowed(fixed(), elsewhere("unseen")).elastic, undefined);
});

test("HEY-603: a lease that had shrunk and is busy on its own scope grows though the rest of its use cannot be told", () => {
  assert.equal(look(shrunkSince(0), elsewhere("unseen", { cores: 2 }), 60_000).elastic?.most, 4);
  assert.equal(look(shrunkSince(0), elsewhere("unseen", { cores: 0.5 }), 60_000).elastic?.most, 2);
});

test("HEY-603: a size changed during a look that cannot be told still stands 30 s before the lease grows", () => {
  const resized = look({ ...shrunkSince(0), jobs: 3 }, elsewhere("unseen", { cores: 3 }), 60_000);
  assert.equal(resized.elastic?.most, 2);
  assert.equal(look(resized, elsewhere("unseen", { cores: 3 }), 90_000).elastic?.most, 4);
});

test("HEY-603: a lease that named its cores is no longer said to be mostly idle once it is busy and the rest of its use cannot be told", () => {
  const idle = windowed(fixed({ asked: 12 }), host());
  assert.equal(idleLeases([idle]).length, 1);
  const unseen = look(idle, elsewhere("unseen", { cores: 8 }), IDLE_WINDOW_MS + 1000);
  assert.deepEqual(idleLeases([unseen]), []);
});
