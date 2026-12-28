/**
 * A COMMAND INSIDE `budget run` THAT HAS TO WAIT FOR A SUITE SLOT DOES NOT KEEP THE CORES (HEY-506): a real socket and desk over a made-up host, a private slot folder with
 * both slots held, and this process standing for the `budget run` that holds a lease. Never the host's board or slots.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { present } from "../../lib/present.ts";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { environment, freshIn, killAll, until } from "../../packaging/slot-ceiling/slot-ceiling.test.support.ts";
import { locksAreListed } from "../../packaging/slot-ceiling/slot-lock.test.support.ts";
import type { SlotRelease } from "../../suite-slots/suite-slot-hold.types.ts";
import { holdSuiteSlot } from "../../suite-slots/suite-slot-hold-program.ts";
import { lockedSlots, lockFileOf, WAITS_LOG } from "../../suite-slots/suite-slot-record.ts";
import { runUnderSlot } from "../../suite-slots/suite-slots-program.ts";
import { connectJobserver } from "./client.ts";
import { asked, closedAfter, madeUpDesk, socketStateDirectory } from "./desk.test.support.ts";
import type { Desk } from "./desk.ts";
import type { EndLease, FullSlots, ParkedHost, Wanting } from "./parking.e2e.test.types.ts";
import { jobserverSocket, serveJobserver } from "./socket.ts";

const scratch = temporaryDirectoryForFile("suite-parking-");
const fresh = freshIn(scratch);
const started: ReturnType<typeof spawn>[] = [];
after(() => killAll(started, scratch));

/** A desk on a served socket where this process holds a lease of 8 cores, and a full slot folder. */
async function parkedHost(): Promise<ParkedHost> {
  const { desk, served, host } = await servedDesk();
  asked(desk, { pid: process.pid, jobs: 8, name: "check" });
  const slots = await fullSlots();
  const said: string[] = [];
  const given = { ...environment(slots.directory), ATOMAUT_HOST: host, ATOMAUT_TICKET_HOST: undefined, ATOMAUT_BUDGET_RUN: `${process.pid}:check` };
  const write = (text: string): void => { said.push(text); };
  const isWaitingForCores = (): boolean => said.some((text) => text.includes("a slot is free; waiting for the cores it gave back"));
  const mine = () => present(desk.leases().find((lease) => lease.pid === process.pid), "the lease of this test process");
  return { desk, served, slots, environment: given, write, isWaitingForCores, mine, takeCores: () => takeCores(desk) };
}

/** A made-up desk served on a socket of its own, and the host file that names it. */
async function servedDesk() {
  const state = socketStateDirectory();
  const host = join(fresh("host"), "host.json");
  writeFileSync(host, JSON.stringify({ stateDir: state }));
  const { desk, world } = madeUpDesk();
  world.units[process.pid] = "agent-org-run-HEY_1";
  const served = await serveJobserver(jobserverSocket(state), desk);
  closedAfter(() => served.close());
  return { desk, served, host };
}

/** Have another lease on `desk` take the cores that a parked one gave back, and answer how it ends. */
function takeCores(desk: Desk): EndLease {
  const other = asked(desk, { pid: 2, jobs: 12, name: "other" }).answers[0];
  assert.equal(other.ok, true);
  return () => void desk.release(other.ok ? other.lease.id : "");
}

/**
 * A private slot folder with both slots held, and how to free them and hold them again. Whether `/proc/locks` lists a lock is asked once: it starts a shell, and a wait that asked at every poll would start more of them the slower its programs end.
 */
async function fullSlots(): Promise<FullSlots> {
  const directory = fresh("slots");
  mkdirSync(directory, { recursive: true });
  const isListed = locksAreListed(directory);
  let lockers: ReturnType<typeof spawn>[] = [];
  const hold = async (): Promise<void> => {
    lockers = [0, 1].map((index) => spawn("flock", [lockFileOf(directory, index), "sleep", "60"], { stdio: "ignore", detached: true }));
    started.push(...lockers);
    await until("both slots to be locked", () => [0, 1].every((index) => existsSync(lockFileOf(directory, index))) && (!isListed || lockedSlots(directory, [0, 1]) === 2));
  };
  const free = async (isTakenAgain = (): boolean => false): Promise<void> => {
    for (const locker of lockers) process.kill(-present(locker.pid, "the process id of the locker"), "SIGKILL");
    await until("both slots to be free", () => !isListed || isTakenAgain() || lockedSlots(directory, [0, 1]) === 0);
  };
  await hold();
  return { directory, free, hold };
}

/** A command run in a slot of `host`. */
function commandRun(host: ParkedHost): Wanting {
  const marker = join(fresh("went-on"), "mark");
  const status = runUnderSlot({ command: "touch", args: [marker], dir: host.slots.directory, env: { ...host.environment }, pollMs: 50, write: host.write, output: "ignore" });
  return { hasSlot: () => existsSync(marker), done: async () => assert.equal(await status, 0) };
}

/** A suite run that takes a slot of `host`, as an rstest config does. */
function suiteRun(host: ParkedHost): Wanting {
  let release: SlotRelease | null = null;
  const taking = (async () => { release = await takeFor(host); })();
  return { hasSlot: () => release !== null, done: async () => {
    await taking;
    await present(release, "the release action for the taken slot")();
  } };
}

const takeFor = (host: ParkedHost, signal?: AbortSignal): Promise<SlotRelease> =>
  holdSuiteSlot({ label: "waits", dir: host.slots.directory, env: { ...host.environment }, platform: "linux", pollMs: 50, write: host.write, signal });

/** The two ways a run takes a slot. */
const WAYS = { "a command in a slot": commandRun, "a suite run": suiteRun };

for (const [way, start] of Object.entries(WAYS)) {
  test(`${way} takes a freed slot only once its cores are booked, and holds neither while it waits for them`, async () => {
    const host = await parkedHost();
    const run = start(host);
    await until("the lease to be parked", () => host.desk.held().jobs === 0);
    const endOther = host.takeCores();
    await sleep(200);
    assert.equal(host.isWaitingForCores(), false, "with both slots held it asks for no cores");
    await host.slots.free();
    await until("the run to wait for its cores", host.isWaitingForCores);
    assert.equal(lockedSlots(host.slots.directory, [0, 1]), 0);
    assert.equal(host.mine().jobs, 0);
    assert.equal(run.hasSlot(), false);
    endOther();
    await until("the run to have its slot", run.hasSlot);
    assert.equal(host.mine().jobs, 8);
    await run.done();
    assert.match(readFileSync(join(host.slots.directory, WAITS_LOG), "utf8"), /\t\d+\t[01]\t/, "the wait for the slot is recorded, with how long it was");
  });

  test(`${way} that loses the freed slot to a quicker run gives its cores back again`, async () => {
    const host = await parkedHost();
    const run = start(host);
    await until("the lease to be parked", () => host.desk.held().jobs === 0);
    const endOther = host.takeCores();
    await host.slots.free();
    await until("the run to wait for its cores", host.isWaitingForCores);
    await host.slots.hold();
    endOther();
    await until("the lease to be parked again", () => host.desk.held().jobs === 0 && host.mine().parked !== undefined);
    assert.equal(run.hasSlot(), false);
    await host.slots.free(run.hasSlot);
    await until("the run to have its slot", run.hasSlot);
    assert.equal(host.mine().jobs, 8);
    await run.done();
  });
}

test("a board that goes away while a run waits for its cores leaves it to take the free slot", async () => {
  const host = await parkedHost();
  const run = commandRun(host);
  await until("the lease to be parked", () => host.desk.held().jobs === 0);
  host.takeCores();
  await host.slots.free();
  await until("the run to wait for its cores", host.isWaitingForCores);
  await host.served.close();
  await until("the run to have its slot", run.hasSlot);
  await assert.doesNotReject(run.done);
});

test("a signal that aborts a suite run's wait for its cores ends the wait and lets the lease go", async () => {
  const host = await parkedHost();
  const ending = new AbortController();
  const taking = takeFor(host, ending.signal);
  await until("the lease to be parked", () => host.desk.held().jobs === 0);
  host.takeCores();
  await host.slots.free();
  await until("the run to wait for its cores", host.isWaitingForCores);
  ending.abort();
  await assert.rejects(taking, { name: "AbortError" });
  await until("its lease to be booked again", () => host.mine().jobs === 8);
  assert.equal(lockedSlots(host.slots.directory, [0, 1]), 0);
});

test("a lease is booked again when the connection that parked it closes", async () => {
  const path = jobserverSocket(socketStateDirectory());
  const { desk } = madeUpDesk();
  const served = await serveJobserver(path, desk);
  closedAfter(() => served.close());
  asked(desk, { pid: 1, jobs: 8, name: "check" });
  const client = await connectJobserver(path);
  assert.deepEqual(await client.park(1), { ok: true });
  const budget = await client.budget(1);
  assert.deepEqual(budget.parked, [{ name: "check", jobs: 8 }]);
  client.close();
  await until("the lease to be booked again", () => desk.held().jobs === 8);
});

test("a wait for a slot that its signal ends lets the parked lease go, so its cores are booked again", async () => {
  const state = socketStateDirectory();
  const host = join(scratch, "ended-host.json");
  writeFileSync(host, JSON.stringify({ stateDir: state }));
  const { desk, world } = madeUpDesk();
  world.units[process.pid] = "agent-org-run-HEY_1";
  const served = await serveJobserver(jobserverSocket(state), desk);
  closedAfter(() => served.close());
  asked(desk, { pid: process.pid, jobs: 8, name: "check" });
  const slots = await fullSlots();
  const ending = new AbortController();
  const environment_ = { ...environment(slots.directory), ATOMAUT_HOST: host, ATOMAUT_BUDGET_RUN: `${process.pid}:check` };
  const taking = holdSuiteSlot({ label: "waits", dir: slots.directory, env: environment_, pollMs: 50, write: () => {}, signal: ending.signal });
  await until("the lease to be parked", () => desk.held().jobs === 0);
  ending.abort();
  await assert.rejects(taking);
  await until("the lease to be booked again", () => desk.held().jobs === 8);
});
