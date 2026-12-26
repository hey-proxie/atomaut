// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the host is made up in memory from recorded numbers
/**
 * HEY-446: the recorded figures, and the guard cases, replayed on the desk.
 *
 * THE FIXTURE IS THE PUBLISHED FIGURES of 2026-12-26 17:49Z to 18:19Z (means over 71 samples; the samples themselves were not kept), and the peaks ai-server kept of the two `hey436` commands. Where a case is made up, it says so.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { admit } from "../host-pressure/admission.ts";
import type { Peak } from "../host-pressure/peaks.types.ts";
import { FLOOR, GB, hostSample, scopeSample } from "../host-pressure/samples.test.support.ts";
import type { HostSample } from "../host-pressure/sample.types.ts";
import { asked, madeUpDesk } from "./desk.test.support.ts";
import type { Desk } from "./desk.ts";
import { floorOf } from "./floor.ts";
import type { Ask, Ledger } from "./index.types.ts";
import { freeTokens } from "./ledger.ts";
import { runCores } from "./run-cores.ts";

const AGENTS = { cores: 16, leasedJobs: 8, runsSampled: [[5, 0.6], [6, 0.4]], coresPerRun: 0.16 } as const;

/** The peaks ai-server kept of each command, as gigabytes and the jobs that made them. */
const KEPT: Readonly<Record<string, readonly (readonly [number, number])[]>> = {
  "hey436-suite": [[8.16, 12], [6.7, 12], [8.86, 11], [7.3, 11], [7.23, 11], [6.64, 11]],
  "hey436-check": [[3.15, 10], [8.4, 11], [8.02, 11]],
};
const HELD = { jobs: 11, memoryBytes: 16 * GB } as const;
const WAITING = { name: "hey439-proof-2821", single: true, memoryBytes: 4 * GB } as const;

const peaksOf = (kept: readonly (readonly [number, number])[]): Peak[] => kept.map(([gigabytes, jobs], at) => ({ memoryBytes: gigabytes * GB, cores: 5.5, at, jobs }));

const unitOf = (run: number): string => `agent-org-run-HEY_${run}`;

/** A scope for each of the runs' `cores`, in order. */
const scopesOf = (cores: readonly number[]) => cores.map((each, at) => scopeSample({ unit: unitOf(at + 1), scope: `${unitOf(at + 1)}-1.scope`, bytes: GB, cores: each }));

const quiet = (runs: number, cores: number = AGENTS.coresPerRun): number[] => Array.from({ length: runs }, () => cores);

/** How many more jobs the agents host gives with `cores` used by each run than when a run holds one core, which is what a run with no figure still does. */
function gained(cores: readonly number[]): number {
  const unread = hostSample({ scopes: scopesOf(cores).map(({ cores: _figure, ...scope }) => scope) });
  return free(hostSample({ scopes: scopesOf(cores) }), cores.length) - free(unread, cores.length);
}

/** The cores no one holds on a host of `sample` with `runs` live runs beside the agents' leases. */
function free(sample: HostSample, runs: number): number {
  const ledger: Ledger = [{ id: "l", unit: null, name: "leased", jobs: AGENTS.leasedJobs, memoryBytes: GB, pid: 9, at: 0, baselineBytes: 0 }];
  return freeTokens(ledger, sample, runCores(ledger, sample, runs));
}

test("HEY-446: on the recorded figures agents gives at least 4 more cores to waiting work", () => {
  const weighted = AGENTS.runsSampled.reduce((sum, [runs, share]) => sum + gained(quiet(runs)) * share, 0);
  assert.deepEqual(AGENTS.runsSampled.map(([runs]) => gained(quiet(runs))), [4, 5]);
  assert.ok(weighted >= 4, String(weighted));
});

test("HEY-446: made up: with one run in six above half a core, agents still gives at least 4 more", () => {
  assert.ok(gained([0.9, 0.03, 0.03, 0.03, 0.03, 0.03]) >= 4);
});

/** Whether the ask that waited is given beside the lease of the command `name`, whose client caps apart when `apart` says so, and that nothing is then booked past the floor. */
function isGivenBeside(name: string, apart: Partial<Ask>): boolean {
  const { desk, world } = deskWith(20 * GB, quiet(5));
  asked(desk, { pid: 1, name, ...HELD, ...apart });
  const waiting = asked(desk, { pid: 2, ...WAITING, wait: true });
  assertAboveFloor(world.sample as HostSample, desk.leases());
  return waiting.answers[0]!.ok;
}

test("HEY-446: on the recorded figures the 4 GB that waited beside each hey436 command is given, and nothing is booked past the floor", () => {
  const given = Object.keys(KEPT).map((name) => [isGivenBeside(name, {}), isGivenBeside(name, { capsApart: true })]);
  assert.deepEqual(given, [[false, true], [false, true]]);
});

/** The memory available on the host of `sample` once every lease of `ledger` uses all that is booked for it is at least its floor. */
function assertAboveFloor(sample: HostSample, ledger: Ledger): void {
  const booked = ledger.reduce((sum, lease) => sum + lease.memoryBytes, 0);
  assert.ok(sample.availableBytes - booked >= floorOf(sample), `${booked / GB} GB booked`);
}

/** A desk over a host that has `over` bytes to give over its floor, the two commands' peaks, and `cores` used by each live run. */
function deskWith(over: number, cores: readonly number[]) {
  const made = madeUpDesk();
  made.world.sample = hostSample({ availableBytes: FLOOR + over, scopes: scopesOf(cores) });
  made.world.runs = cores.length;
  made.world.units = Object.fromEntries(Array.from({ length: 20 }, (_, at) => [at + 1, unitOf(at + 1)]));
  made.world.peaks = Object.fromEntries(Object.entries(KEPT).map(([name, kept]) => [`cmd:${name}`, peaksOf(kept)]));
  return made;
}

const SMALL_ASK: Partial<Ask> = { name: "hey436-suite", ...HELD, capsApart: true, wait: true };

test("HEY-446: 2026-12-26 14:11Z: with runs using memory outside a lease until the host is under its floor or under pressure, nothing is given", () => {
  const underFloor = deskWith(-GB, quiet(5, 0.01));
  const pressed = deskWith(20 * GB, quiet(5, 0.01));
  pressed.world.state = { state: "pressure", why: "memory some 12.0%", quiet: 0 };
  for (const { desk } of [underFloor, pressed]) {
    assert.equal(asked(desk, { pid: 1, ...SMALL_ASK }).answers[0]!.ok, false);
    assert.deepEqual(desk.leases(), []);
  }
});

test("HEY-446: 2026-12-24 13:17Z: with memory stalls at the pressure mark and idle cores, no lease and no start is given", () => {
  const { desk, world } = deskWith(20 * GB, quiet(5, 0));
  world.state = { state: "pressure", why: "memory some 12.0%", quiet: 0 };
  assert.equal(asked(desk, { pid: 1, jobs: 1, name: "one" }).answers[0]!.ok, false);
  const start = admit({ role: "plan", keys: [] }, { sample: world.sample, state: world.state, ledger: desk.leases(), peaks: {} }, { runs: 5, claims: [] });
  assert.ok("wait" in start, JSON.stringify(start));
});

const heldBy = (desk: Desk): number => desk.leases().reduce((sum, lease) => sum + lease.jobs, 0);

/** The most jobs leased at once while ten quiet runs each put the `ask` at the same time and each gives its lease back in turn. */
function mostAtOnce(ask: Partial<Ask>): number {
  const { desk } = deskWith(400 * GB, quiet(10, 0.05));
  const asks = Array.from({ length: 10 }, (_, at) => asked(desk, { pid: at + 1, name: `build-${at}`, wait: true, ...ask }));
  const most = Math.max(heldBy(desk), ...Array.from({ length: 10 }, () => releaseOne(desk)));
  assert.ok(asks.every(({ answers }) => answers.at(-1)!.ok));
  return most;
}

/** Give back the oldest lease of `desk`, and the jobs leased once it is. */
function releaseOne(desk: Desk): number {
  const [first] = desk.leases();
  assert.ok(first !== undefined, "nothing is leased");
  desk.release(first.id);
  return heldBy(desk);
}

test("HEY-446: ten runs that start a build in the same second stay within the cores", () => {
  const wide = mostAtOnce({ jobs: 12 });
  const single = mostAtOnce({ single: true });
  assert.ok(wide <= 14, String(wide));
  assert.ok(single <= 16, String(single));
});

test("HEY-446: a run that builds outside a lease is counted at what it uses, so an ask for 4 waits", () => {
  const { desk } = deskWith(20 * GB, [12, 0.1]);
  assert.match(JSON.stringify(asked(desk, { pid: 2, jobs: 4 }).answers), /waits for CPU|cores that live runs/);
  assert.equal(asked(deskWith(20 * GB, [0.1, 0.1]).desk, { pid: 2, jobs: 4 }).answers[0]!.ok, true);
});

test("HEY-446: a leased command's scope is not the run's own use, in what is left and in what a queued ask is told", () => {
  const { desk, world } = deskWith(20 * GB, [0.1, 0.1]);
  const scope = `${unitOf(1)}-cmd-1.scope`;
  asked(desk, { pid: 1, jobs: 8, scope });
  const sample = world.sample as HostSample;
  world.sample = { ...sample, scopes: [...sample.scopes, scopeSample({ unit: unitOf(1), scope, bytes: GB, cores: 8 })] };
  const waiting = asked(desk, { pid: 2, jobs: 13, wait: true });
  assert.equal(waiting.answers[0]!.ok, false);
  assert.doesNotMatch(JSON.stringify(waiting.answers), /cannot start/);
});
