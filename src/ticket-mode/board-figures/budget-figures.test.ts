// @ts-check
/** HEY-496: the figures of who holds the cores and what waits for them, from a made-up ledger, sample and list of asks */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Sample } from "../failure-alerts/remote-write.types.ts";
import type { HostView } from "../host-pressure/admission.types.ts";
import type { ServiceSample } from "../host-pressure/sample.types.ts";
import { GB, hostSample, scopeSample } from "../host-pressure/samples.test.support.ts";
import { keptWords } from "../jobserver/waiting/waiting.ts";
import { ask, lease } from "./budget-figures.test.support.ts";
import { budgetSamples, cleanedName, MAX_NAMES, sentNames } from "./budget-figures.ts";
import type { BudgetReads, MakeSample } from "./figures.types.ts";

const make: MakeSample = (name, value, labels = {}) => ({ labels: { __name__: name, host: "h", ...labels }, value });
const TEAMS: ReadonlySet<string> = new Set(["hey", "a11"]);

/** A service outside the runs that is heavy enough to hold a core. */
const heavy: ServiceSample = { service: "big.service", bytes: 8 * GB, recentBytes: 8 * GB };

/** A host view over `ledger`, of 16 cores, 24 GB to give and no live run, with `over` in place of what it names. */
const view = (ledger: HostView["ledger"], over: Partial<HostView> = {}): HostView => ({ sample: hostSample(), state: null, ledger, peaks: {}, runs: 0, ...over });

const figures = (over: Partial<BudgetReads>): Sample[] => budgetSamples(make, { host: view([]), waits: [], earlier: new Map(), teams: TEAMS, ...over });

/** The values of the figure `name` of `samples`, by the lease name, or "" for none. */
const valuesOf = (samples: readonly Sample[], name: string): Record<string, number> =>
  Object.fromEntries(samples.filter((sample) => sample.labels.__name__ === name).map((sample) => [sample.labels.name ?? "", sample.value]));

test("HEY-496: cores and memory are booked by lease name, two leases of one name added, beside what is free", () => {
  const builds = [lease({ jobs: 2, memoryBytes: GB, name: "build" }), lease({ id: "l2", jobs: 3, memoryBytes: 2 * GB, name: "build" })];
  const busy = hostSample({ services: [heavy] });
  const host = view([...builds, lease({ id: "l3", jobs: 1, memoryBytes: GB, name: "lint" })], { runs: 4, sample: busy });
  const samples = figures({ host });
  assert.deepEqual(valuesOf(samples, "atomaut_cores_leased"), { build: 5, lint: 1 });
  assert.deepEqual(valuesOf(samples, "atomaut_memory_leased_bytes"), { build: 3 * GB, lint: GB });
  assert.deepEqual(valuesOf(samples, "atomaut_cores_total"), { "": 16 });
  assert.deepEqual(valuesOf(samples, "atomaut_cores_runs"), { "": 4 });
  assert.deepEqual(valuesOf(samples, "atomaut_cores_services"), { "": 1 });
  assert.deepEqual(valuesOf(samples, "atomaut_cores_free"), { "": 5 });
  assert.deepEqual(valuesOf(samples, "atomaut_memory_free_bytes"), { "": 20 * GB });
});

test("HEY-496: a command short of cores or behind kept cores is counted by name with its longest wait, and any other apart", () => {
  const waits = [
    ask({ name: "test", freeJobs: 0, waitedMs: 5000, reason: "waits for CPU: asks for 2 jobs, 0 free" }),
    ask({ name: "test", waitedMs: 90_000, reason: keptWords(ask({ name: "older" })) }),
    ask({ name: "build" }),
  ];
  const samples = figures({ waits });
  assert.deepEqual(valuesOf(samples, "atomaut_core_waits"), { test: 2 });
  assert.deepEqual(valuesOf(samples, "atomaut_core_wait_longest_seconds"), { test: 90 });
  assert.deepEqual(valuesOf(samples, "atomaut_commands_waiting_otherwise"), { "": 1 });
});

test("HEY-496: a host that cannot be read, or none, gives no free, total or run figure, and the leases are still sent", () => {
  const unread = view([lease({})], { sample: { at: 0, unavailable: "no /proc", cores: 16, freeBytes: GB } });
  const read = ["atomaut_cores_total", "atomaut_cores_free", "atomaut_cores_runs", "atomaut_memory_free_bytes"];
  for (const host of [unread, undefined]) {
    const names = new Set(figures({ host }).map((sample) => sample.labels.__name__));
    assert.deepEqual(read.filter((name) => names.has(name)), []);
  }
  assert.deepEqual(valuesOf(figures({ host: unread }), "atomaut_cores_leased"), { build: 2 });
});

test("HEY-496: a host view that counts no live runs books no core for them", () => {
  const host: HostView = { sample: hostSample(), state: null, ledger: [], peaks: {} };
  assert.deepEqual(valuesOf(figures({ host }), "atomaut_cores_runs"), { "": 0 });
});

test("HEY-496: a lease name loses numbers and ticket keys, and is unnamed when nothing is left", () => {
  const names = ["hey439-proof-2769", "check-changed-hey-389", "ui-rstest-377", "HEY-496", "a11-446 Test"];
  const cleaned = names.map((name) => cleanedName(name, TEAMS));
  assert.deepEqual(cleaned, ["proof", "check-changed", "ui-rstest", "unnamed", "test"]);
  assert.equal(cleanedName("check-changed-hey-389", new Set()), "check-changed-hey");
  assert.equal(cleanedName("hey9 hey439b a11y e2e", TEAMS), "a11y-e2e");
  assert.equal(cleanedName("x".repeat(60), TEAMS), "x".repeat(40));
  assert.equal(cleanedName("(build) abc9", TEAMS), "build-abc9");
});

test("HEY-496: at most 20 names are sent, the largest kept and the rest added under other", () => {
  const letters = "abcdefghijklmnopqrstu".split("");
  const ledger = letters.map((name, index) => lease({ id: name, name, jobs: index + 1 }));
  const waits = letters.map((name, index) => ask({ name, freeJobs: 0, waitedMs: (index + 1) * 1000 }));
  const samples = figures({ host: view(ledger), waits });
  const booked = valuesOf(samples, "atomaut_cores_leased");
  assert.equal(Object.keys(booked).length, MAX_NAMES);
  assert.deepEqual([booked.other, booked.a, booked.b, booked.c], [3, undefined, undefined, 3]);
  assert.equal(valuesOf(samples, "atomaut_core_wait_longest_seconds").other, 2);
  const capless = figures({ host: view(ledger.slice(0, MAX_NAMES)) });
  const twenty = valuesOf(capless, "atomaut_cores_leased");
  assert.equal("other" in twenty, false);
});

test("HEY-496: a name that has gone is sent as 0, and owed no more once that 0 has got through", () => {
  const first = figures({ host: view([lease({})]), waits: [ask({ freeJobs: 0 })] });
  const earlier = sentNames(first);
  assert.deepEqual(earlier.keys().filter((figure) => !/leased|core_wait/.test(figure)).toArray(), []);
  const second = figures({ earlier });
  assert.deepEqual(valuesOf(second, "atomaut_cores_leased"), { build: 0 });
  assert.deepEqual(valuesOf(second, "atomaut_memory_leased_bytes"), { build: 0 });
  assert.deepEqual(valuesOf(second, "atomaut_core_waits"), { test: 0 });
  assert.deepEqual(valuesOf(second, "atomaut_core_wait_longest_seconds"), { test: 0 });
  const third = figures({ earlier: sentNames(second) });
  assert.deepEqual(valuesOf(third, "atomaut_cores_leased"), {});
});

test("HEY-528: the free cores that leases could hold and the age of the oldest line are sent for wide and for fixed leases", () => {
  const couldHold = { cores: { wide: 3, fixed: 0 }, seconds: { wide: 120, fixed: 0 } };
  const samples = figures({ host: view([], { couldHold }) });
  const sent = (name: string) => samples.filter((sample) => sample.labels.__name__ === name).map((sample) => [sample.labels.lease, sample.value]);
  assert.deepEqual(sent("atomaut_cores_could_hold"), [["wide", 3], ["fixed", 0]]);
  assert.deepEqual(sent("atomaut_could_hold_seconds"), [["wide", 120], ["fixed", 0]]);
});

test("HEY-553: the memory held for each service no lease covers is sent by its name, adds up to what free memory loses, and closes with a 0", () => {
  const held = (service: string, bytes: number): ServiceSample => ({ service, bytes: GB, recentBytes: GB + bytes });
  const services = [held("atomaut-herdr.service", 8 * GB), held("atomaut-ticket-HEY-553-dev.service", GB), held("leased.service", 2 * GB), held("idle.service", 0)];
  const ledger = [lease({ service: "leased.service", memoryBytes: 0 })];
  const samples = figures({ host: view(ledger, { sample: hostSample({ services }) }) });
  assert.deepEqual(valuesOf(samples, "atomaut_memory_services_bytes"), { "atomaut-herdr": 8 * GB, "atomaut-ticket-dev": GB });
  const bare = figures({ host: view(ledger) });
  const [without] = Object.values(valuesOf(bare, "atomaut_memory_free_bytes"));
  assert.deepEqual(valuesOf(samples, "atomaut_memory_free_bytes"), { "": without - 9 * GB });
  const next = figures({ earlier: sentNames(samples) });
  assert.deepEqual(valuesOf(next, "atomaut_memory_services_bytes"), { "atomaut-herdr": 0, "atomaut-ticket-dev": 0 });
  const unread = view([], { sample: { at: 0, unavailable: "no /proc", cores: 16, freeBytes: GB } });
  assert.deepEqual(valuesOf(figures({ host: unread }), "atomaut_memory_services_bytes"), {});
});

test("HEY-560: what the leases of a name hold in their scopes is sent beside what they booked, and nothing where it cannot be seen", () => {
  const ledger = [lease({ scope: "one.scope" }), lease({ id: "l2", scope: "two.scope" }), lease({ id: "l3" }), lease({ id: "l4", name: "lint" })];
  const scopes = [scopeSample({ unit: "u", scope: "one.scope", bytes: GB }), scopeSample({ unit: "u", scope: "two.scope", bytes: 2 * GB })];
  const seen = figures({ host: view(ledger, { sample: hostSample({ scopes }) }) });
  assert.deepEqual(valuesOf(seen, "atomaut_memory_lease_used_bytes"), { build: 3 * GB });
  const unread = view(ledger, { sample: { at: 0, unavailable: "no /proc", cores: 16, freeBytes: GB } });
  assert.deepEqual(valuesOf(figures({ host: unread }), "atomaut_memory_lease_used_bytes"), {});
});

test("HEY-560: a use that is not seen is owed no 0 while its lease is held, and one that has gone is", () => {
  const scopes = [scopeSample({ unit: "u", scope: "one.scope", bytes: GB })];
  const held = lease({ scope: "one.scope" });
  const seen = view([held], { sample: hostSample({ scopes }) });
  const earlier = sentNames(figures({ host: seen }));
  const unseen = view([held]);
  assert.deepEqual(valuesOf(figures({ host: unseen, earlier }), "atomaut_memory_lease_used_bytes"), {});
  assert.deepEqual(valuesOf(figures({ earlier }), "atomaut_memory_lease_used_bytes"), { build: 0 });
});

test("HEY-560: the commands that wait for memory are counted, and one short of cores is not", () => {
  const waits = [ask({}), ask({ reason: "waits for memory: the host has 1 GB available" }), ask({ freeJobs: 0, reason: "waits for CPU: asks for 2 jobs, 0 free" })];
  assert.deepEqual(valuesOf(figures({ waits }), "atomaut_memory_waits"), { "": 2 });
  assert.deepEqual(valuesOf(figures({}), "atomaut_memory_waits"), { "": 0 });
});

test("HEY-560: a name whose used bytes move under other is sent a 0 of its own", () => {
  const letters = "abcdefghijklmnopqrstu".split("");
  const ledger = letters.map((name) => lease({ id: name, name, scope: `${name}.scope` }));
  const scopes = letters.map((name, index) => scopeSample({ unit: "u", scope: `${name}.scope`, bytes: index + 1 }));
  const sample = hostSample({ scopes });
  const host = view(ledger, { sample });
  const first = view(ledger.slice(0, 1), { sample });
  const earlier = sentNames(figures({ host: first }));
  const used = valuesOf(figures({ host, earlier }), "atomaut_memory_lease_used_bytes");
  assert.deepEqual([used.a, used.other], [0, 3]);
});

test("HEY-581: the cores each lease's scope and its parts use are sent by name, and none for a scope that was not seen, not even 0", () => {
  const sample = hostSample({ scopes: [scopeSample({ unit: "u", scope: "a-cmd-1.scope", bytes: GB, cores: 1.5 }), scopeSample({ unit: "u", scope: "a-cmd-12-break-check.scope", bytes: GB, cores: 2 })] });
  const ledger = [lease({ name: "build", scope: "a-cmd-1.scope" }), lease({ id: "l2", name: "lint", scope: "gone.scope" }), lease({ id: "l3", name: "bare" })];
  const samples = figures({ host: view(ledger, { sample }), earlier: new Map([["atomaut_cores_lease_used", ["lint", "over"]]]) });
  assert.deepEqual(valuesOf(samples, "atomaut_cores_lease_used"), { build: 3.5, over: 0 });
});
