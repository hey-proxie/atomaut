/** HEY-143: under memory pressure the largest run that is not the board's own is frozen, one at a time, and thawed once the host is calm */
import { keptIdle, keptLanded, startBackgroundWrites } from "../../lib/state-files/kept-writes.ts";
import { endBackgroundWrites } from "../../lib/state-files/kept-writes.test.support.ts";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { boardSignalsPath, loadSignals } from "../board-signals/store.ts";
import { FROZEN_FILE, frozenMatcher, Relief } from "./relief.ts";
import type { ReliefSeams } from "./relief.types.ts";
import type { HostSample, ScopeSample } from "./sample.types.ts";
import { GB, hostSample, scopeSample, stall } from "./samples.test.support.ts";
import { pressureState } from "./state.ts";
import type { PressureState } from "./state.types.ts";
import type { DrivingUnits } from "./relief.types.ts";

const OWN = "agent-org-run-HEY_1";
const BIG = "agent-org-run-HEY_2";
const SMALL = "agent-org-run-HEY_3";

/** A scope of the run `unit` using `gigabytes`, with `over` in place of what it names. */
const scope = (unit: string, gigabytes: number, over: Partial<ScopeSample> = {}): ScopeSample => scopeSample({ unit, scope: `${unit}-1.scope`, bytes: gigabytes * GB, ...over });

/** The board's own run, the publish run, a large run and a small one. */
const SCOPES = [scope(OWN, 12), scope("agent-org-run-publish", 11), scope(BIG, 9), scope(SMALL, 2)];

/** Memory stalls, and does not fall from one look to the next. */
const PRESSED: Partial<HostSample> = { psi: { memory: stall(30), cpu: stall(), io: stall() } };

const units = (relief: Relief): string[] => relief.frozen().map(({ unit }) => unit);

afterEach(endBackgroundWrites);

test("HEY-143: the largest run that is not the board's own is frozen after two looks of pressure, and written down first", async () => {
  const host = reliefOver();
  const onDisk: string[] = [];
  const relief = new Relief({ ...host.seams, write: async (path, text) => void onDisk.push(`${text} ${readFileSync(join(host.stateDir, FROZEN_FILE), "utf8").includes(BIG)} ${path}`) });
  await host.look(relief, PRESSED);
  assert.deepEqual(onDisk, [], "one look is not enough");
  await host.look(relief, PRESSED);
  assert.deepEqual(onDisk, [`1 true /slice/${BIG}-1.scope/cgroup.freeze`], "the publish run is larger and is the board's own; so is the instance's");
});

test("HEY-143: one run is frozen at a time, the next only after 30 seconds more of pressure, and it is said once when none is left", async () => {
  const host = reliefOver();
  const relief = new Relief(host.seams);
  await host.looks(relief, 7, PRESSED);
  assert.deepEqual(units(relief), [BIG]);
  await host.look(relief, PRESSED);
  assert.deepEqual(units(relief), [BIG, SMALL]);
  await host.looks(relief, 20, PRESSED);
  assert.deepEqual(units(relief), [BIG, SMALL]);
  assert.deepEqual(host.logged.filter((line) => line.includes("nothing is killed")).length, 1);
});

test("HEY-143: pressure that is falling, or that is not of memory, freezes nothing", async () => {
  const host = reliefOver();
  const relief = new Relief(host.seams);
  for (const some of [40, 30, 20, 12]) await host.look(relief, { psi: { memory: stall(some), cpu: stall(), io: stall() } });
  assert.deepEqual(units(relief), [], "the pressure is going away by itself");
  await host.look(relief, { psi: { memory: stall(12), cpu: stall(), io: stall() } });
  assert.deepEqual(units(relief), [BIG], "and it is frozen once it stops falling");
  const other = reliefOver();
  const idle = new Relief(other.seams);
  await other.looks(idle, 10, { psi: { memory: stall(), cpu: stall(90), io: stall(0, 50) } });
  assert.deepEqual(units(idle), []);
});

test("HEY-143: a frozen run is thawed after 30 seconds of calm, last first, and its worker is told then", async () => {
  const host = reliefOver();
  const relief = new Relief(host.seams);
  await host.looks(relief, 8, PRESSED);
  await host.looks(relief, 5);
  assert.deepEqual(units(relief), [BIG, SMALL]);
  assert.deepEqual(host.told, [], "a frozen agent cannot read");
  await host.look(relief);
  assert.deepEqual(units(relief), [BIG]);
  assert.equal(host.writes.at(-1), `${SMALL}-1.scope=0`);
  await host.looks(relief, 6);
  assert.deepEqual(units(relief), []);
  assert.equal(host.told.length, 2);
  assert.equal(host.told[1], `${BIG}: Your run was frozen for 2 min while the host's memory was under pressure (it used 9.0 GB). Before your next batch, run atomaut budget and size it from the answer.`);
});

test("HEY-143: every member of a frozen batch is read as frozen, by the batch's unit", async () => {
  const host = reliefOver();
  host.phases.set("agent-org-run-b1_1", "running");
  await host.looks(new Relief(host.seams), 2, { ...PRESSED, scopes: [scope("agent-org-run-b1_1", 9)] });
  const frozen = frozenMatcher(host.stateDir);
  assert.deepEqual(["HEY-4", "HEY-5"].map((key) => frozen({ batch: "b1_1", ticket: { key } })), [true, true]);
  assert.equal(frozen({ ticket: { key: "HEY-4" } }), false);
});

test("HEY-143: a restarted instance thaws what the one before it froze", async () => {
  const host = reliefOver();
  await host.looks(new Relief(host.seams), 2, PRESSED);
  const restarted = new Relief(host.seams);
  assert.deepEqual(units(restarted), [BIG]);
  await host.looks(restarted, 6);
  assert.deepEqual(units(restarted), []);
  assert.equal(host.writes.at(-1), `${BIG}-1.scope=0`);
});

test("HEY-143: a run the board moves on is thawed at once, and one whose scopes are gone is forgotten", async () => {
  const host = reliefOver();
  const relief = new Relief(host.seams);
  await host.looks(relief, 2, PRESSED);
  host.phases.set(BIG, "needs-human");
  await host.look(relief, PRESSED);
  assert.deepEqual([units(relief), host.writes.at(-1)], [[], `${BIG}-1.scope=0`]);
  const other = reliefOver();
  const ended = { now: false };
  const gone = new Relief({ ...other.seams, write: async (path, text) => {
    if (ended.now) throw Object.assign(new Error("ENOENT: gone"), { code: "ENOENT" });
    await other.seams.write(path, text);
  } });
  await other.looks(gone, 2, PRESSED);
  ended.now = true;
  await other.look(gone, { scopes: [scope(SMALL, 2)] });
  assert.deepEqual([units(gone), other.told], [[], []]);
});

test("HEY-143: a frozen run whose scopes a look did not see is kept while they are still there", async () => {
  const host = reliefOver();
  const relief = new Relief(host.seams);
  await host.looks(relief, 2, PRESSED);
  await host.look(relief, { ...PRESSED, scopes: [] });
  assert.deepEqual(units(relief), [BIG]);
  await host.looks(relief, 6, { scopes: [] });
  assert.deepEqual([units(relief), host.writes.at(-1)], [[], `${BIG}-1.scope=0`], "and it is thawed once calm, by the scopes it was frozen with");
});

const isDenied = (path: string, text: string, values: readonly string[]): boolean => {
  if (values.includes(text)) return true;
  return path.includes("-cmd-") && text === "1";
};

const refusing = (values: readonly string[]) => {
  const host = reliefOver();
  const relief = new Relief({ ...host.seams, write: async (path, text) => {
    if (isDenied(path, text, values)) throw new Error("EACCES: denied");
    await host.seams.write(path, text);
  } });
  return { host, relief };
};

/** A relief's seams over a throwaway state directory, with what it wrote, told and logged, and the board's phase of each run. */
function reliefOver() {
  const stateDirectory = temporaryDirectory("relief-");
  const writes: string[] = [];
  const told: string[] = [];
  const logged: string[] = [];
  const phases = new Map<string, string>([[OWN, "running"], [BIG, "running"], [SMALL, "running"]]);
  const seams: ReliefSeams = {
    sliceDir: async () => "/slice", ownUnit: OWN, stateDir: stateDirectory,
    write: async (path, text) => void writes.push(`${path.replace("/slice/", "").replace("/cgroup.freeze", "")}=${text}`),
    phaseOf: (unit) => phases.get(unit) ?? null, tell: (unit, text) => void told.push(`${unit}: ${text}`), log: (line) => void logged.push(line),
  };
  let at = 0;
  const look = async (relief: Relief, over: Partial<HostSample> = {}): Promise<void> => {
    const sample = hostSample({ scopes: SCOPES, ...over, at: at += 5_000 });
    await relief.onSample(sample, pressureState(sample, null) satisfies PressureState);
  };
  const looks = async (relief: Relief, count: number, over: Partial<HostSample> = {}): Promise<void> => {
    for (let done = 0; done < count; done += 1) await look(relief, over);
  };
  return { seams, writes, told, logged, phases, stateDir: stateDirectory, look, looks };
}

test("HEY-143: a run frozen in part is put back, and one that cannot be put back is kept for a later thaw", async () => {
  const two = { ...PRESSED, scopes: [scope(BIG, 9), scope(BIG, 1, { scope: `${BIG}-cmd-9.scope` })] };
  const put = refusing([]);
  await put.host.looks(put.relief, 2, two);
  assert.deepEqual([units(put.relief), put.host.writes], [[], [`${BIG}-1.scope=1`, `${BIG}-1.scope=0`]]);
  const stuck = refusing(["0"]);
  await stuck.host.looks(stuck.relief, 2, two);
  assert.deepEqual(units(stuck.relief), [BIG]);
});

test("HEY-143: a batch's run is frozen like any other, since the queue names it", async () => {
  const host = reliefOver();
  const relief = new Relief(host.seams);
  const batch = "agent-org-run-b1766000000000_1";
  host.phases.set(batch, "running");
  await host.looks(relief, 2, { ...PRESSED, scopes: [scope("agent-org-run-publish", 11), scope(batch, 9), scope(SMALL, 2)] });
  assert.deepEqual(units(relief), [batch]);
});

test("HEY-143: a heavy command's scope a frozen run gains is frozen too", async () => {
  const host = reliefOver();
  const relief = new Relief(host.seams);
  await host.looks(relief, 2, PRESSED);
  await host.look(relief, { ...PRESSED, scopes: [...SCOPES, scope(BIG, 1, { scope: `${BIG}-cmd-9.scope` })] });
  assert.equal(host.writes.at(-1), `${BIG}-cmd-9.scope=1`);
});

test("HEY-143: a scope that cannot be frozen is said and not held as frozen", async () => {
  const host = reliefOver();
  const relief = new Relief({ ...host.seams, write: async () => { throw new Error("EACCES: denied"); } });
  await host.looks(relief, 2, PRESSED);
  assert.deepEqual(units(relief), []);
  assert.match(host.logged.join("\n"), /could not be frozen: EACCES/);
});

test("HEY-143: a run frozen for ten minutes raises a run-frozen signal with its ticket's key, and thawing clears it", async () => {
  const host = reliefOver();
  const relief = new Relief(host.seams);
  const only = { ...PRESSED, scopes: [scope(BIG, 9)] };
  await host.looks(relief, 121, only);
  assert.deepEqual(loadSignals(host.stateDir), [], "frozen at the second look, so 9 min 55 s by now");
  await host.look(relief, only);
  const [signal] = loadSignals(host.stateDir);
  assert.deepEqual([signal?.kind, signal?.key, signal?.since], ["run-frozen", "HEY-2", 10_000]);
  assert.match(signal?.reason ?? "", /^HEY-2's run has been frozen for 10 min while the host's memory was short \(it uses 9\.0 GB\)$/);
  await host.looks(relief, 6, { scopes: only.scopes });
  assert.deepEqual(loadSignals(host.stateDir), []);
});

test("HEY-143: a host that cannot be read freezes nothing, and thaws what is frozen", async () => {
  const host = reliefOver();
  const relief = new Relief(host.seams);
  await host.looks(relief, 2, PRESSED);
  for (let at = 0; at < 6; at += 1) await relief.onSample({ at: 100_000 + at, unavailable: "no PSI", cores: 1, freeBytes: 0 }, null);
  assert.deepEqual([units(relief), host.writes.at(-1)], [[], `${BIG}-1.scope=0`]);
});

/** A fleet watch that protects the runs of `units`, which the test changes. */
const driving = (...units: string[]): DrivingUnits & ReliefSeams["fleet"] => {
  const set = new Set(units);
  return { units: set, look: async () => {}, protects: (unit) => set.has(unit) };
};

test("HEY-246: a run that drives the fleet is not frozen when it is the largest, and the largest other run is", async () => {
  const host = reliefOver();
  const relief = new Relief({ ...host.seams, fleet: driving(BIG) });
  await host.looks(relief, 2, PRESSED);
  assert.deepEqual(units(relief), [SMALL]);
  assert.equal(host.writes[0], `${SMALL}-1.scope=1`);
});

test("HEY-246: the same look freezes the largest run when none drives the fleet", async () => {
  const host = reliefOver();
  const relief = new Relief({ ...host.seams, fleet: driving() });
  await host.looks(relief, 2, PRESSED);
  assert.deepEqual(units(relief), [BIG]);
});

test("HEY-246: a run found to drive the fleet after it was frozen is thawed at once", async () => {
  const host = reliefOver();
  const fleet = driving();
  const relief = new Relief({ ...host.seams, fleet });
  await host.looks(relief, 2, PRESSED);
  assert.deepEqual(units(relief), [BIG]);
  fleet.units.add(BIG);
  await host.look(relief, PRESSED);
  assert.deepEqual([units(relief), host.writes.at(-1)], [[], `${BIG}-1.scope=0`]);
});

test("HEY-246: when only runs that drive the fleet are left nothing is frozen, and that is said once", async () => {
  const host = reliefOver();
  const relief = new Relief({ ...host.seams, fleet: driving(BIG, SMALL) });
  await host.looks(relief, 12, PRESSED);
  assert.deepEqual([units(relief), host.writes], [[], []]);
  assert.deepEqual(host.logged.filter((line) => line === "host pressure: only runs that drive the fleet are left, so none is frozen").length, 1);
});

test("HEY-246: the run to freeze is the one holding most in memory and swap together", async () => {
  const host = reliefOver();
  const relief = new Relief(host.seams);
  const swapped = [scope(OWN, 12), scope(BIG, 9), scope(SMALL, 2, { swapBytes: 8 * GB })];
  await host.looks(relief, 2, { ...PRESSED, scopes: swapped });
  assert.deepEqual(units(relief), [SMALL]);
  assert.equal(relief.frozen()[0]!.bytes, 10 * GB);
});

test("HEY-490: a run-frozen card whose write is lost is written again at the next look", async () => {
  const host = reliefOver();
  const relief = new Relief(host.seams);
  const only = { ...PRESSED, scopes: [scope(BIG, 9)] };
  startBackgroundWrites(() => undefined);
  mkdirSync(`${boardSignalsPath(host.stateDir)}.next`, { recursive: true });
  await host.looks(relief, 122, only);
  await assert.rejects(keptLanded(0));
  rmdirSync(`${boardSignalsPath(host.stateDir)}.next`);
  await host.look(relief, only);
  await keptIdle();
  assert.equal(loadSignals(host.stateDir).length, 1);
});
