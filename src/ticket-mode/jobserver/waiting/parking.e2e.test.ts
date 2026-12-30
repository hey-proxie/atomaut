/**
 * A SUITE INSIDE `budget run` THAT HAS TO WAIT TO START DOES NOT KEEP THE CORES (HEY-506, HEY-552): a real socket and desk over a made-up host under pressure, a private slot folder, and this process standing for
 * the `budget run` that holds a lease. Never the host's board or slots.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import { present } from "../../../lib/present.ts";
import { temporaryDirectoryForFile } from "../../../lib/temporary-fixture.ts";
import { needsProc } from "../../../lib/test-runs/needs-proc.ts";
import { environment, freshIn, killAll, until } from "../../../packaging/slot-ceiling/slot-ceiling.test.support.ts";
import type { SlotRelease } from "../../../suite-slots/suite-slot-hold.types.ts";
import { holdSuiteSlot } from "../../../suite-slots/suite-slot-hold-program.ts";
import { waitersIn } from "../../../suite-slots/suite-slot-record.ts";
import { WAITS_LOG } from "../../../suite-slots/suite-slot-record/slot-folder.ts";
import { runUnderSlot } from "../../../suite-slots/suite-slots-program.ts";
import { asked, closedAfter, madeUpDesk, socketStateDirectory } from "../desk.test.support.ts";
import { jobserverSocket, serveJobserver } from "../socket.ts";
import { connectJobserver } from "../socket/client.ts";
import type { ParkedHost, Wanting } from "./parking.e2e.test.types.ts";

const SKIP = { skip: needsProc() };

const scratch = temporaryDirectoryForFile("suite-parking-");
const fresh = freshIn(scratch);
after(() => killAll([], scratch));

/** A made-up desk under pressure on a served socket, where this process holds a lease of 8 cores. */
async function parkedHost(): Promise<ParkedHost> {
  const state = socketStateDirectory();
  const host = join(fresh("host"), "host.json");
  writeFileSync(host, JSON.stringify({ stateDir: state }));
  const { desk, world } = madeUpDesk();
  world.units[process.pid] = "agent-org-run-HEY_1";
  const served = await serveJobserver(jobserverSocket(state), desk);
  closedAfter(() => served.close());
  asked(desk, { pid: process.pid, jobs: 8, name: "check" });
  const calm = world.state;
  world.state = { state: "pressure", why: "made up", quiet: 0 };
  const directory = fresh("slots");
  const said: string[] = [];
  const given = { ...environment(directory), ATOMAUT_HOST: host, ATOMAUT_TICKET_HOST: undefined, ATOMAUT_BUDGET_RUN: `${process.pid}:check` };
  const write = (text: string): void => { said.push(text); };
  const mine = () => present(desk.leases().find((lease) => lease.pid === process.pid), "the lease of this test process");
  const calmDown = (): void => {
    world.state = calm;
    desk.serve();
  };
  return { desk, served, directory, environment: given, write, said: () => said.join(""), mine, calmDown };
}

/** A command run in a slot of `host`. */
function commandRun(host: ParkedHost): Wanting {
  const marker = join(fresh("went-on"), "mark");
  const status = runUnderSlot({ command: "touch", args: [marker], dir: host.directory, env: { ...host.environment }, pollMs: 50, write: host.write, output: "ignore", sleep: async () => {} });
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
  holdSuiteSlot({ label: "waits", dir: host.directory, env: { ...host.environment }, platform: "linux", pollMs: 50, write: host.write, signal });

/** The two ways a run takes a slot. */
const WAYS = { "a command in a slot": commandRun, "a suite run": suiteRun };

for (const [way, start] of Object.entries(WAYS)) {
  test(`${way} that must wait holds neither cores nor a slot, and starts once the board has booked its cores again`, SKIP, async () => {
    const host = await parkedHost();
    const run = start(host);
    await until("the lease to be parked", () => host.desk.held().jobs === 0);
    await until("the wait to be said", () => /this test suite waits to start/.test(host.said()));
    assert.equal(run.hasSlot(), false);
    assert.equal(existsSync(join(host.directory, "slot-0.lock")), false);
    assert.equal(waitersIn(host.directory).length, 1);
    host.calmDown();
    await until("the run to have its slot", run.hasSlot);
    assert.equal(host.mine().jobs, 8);
    await run.done();
    assert.match(readFileSync(join(host.directory, WAITS_LOG), "utf8"), /\t\d+\t0\t/, "the wait is recorded, with how long it was");
  });
}

test("a board that goes away while a run waits leaves this machine's figures to decide", async () => {
  const host = await parkedHost();
  const run = commandRun(host);
  await until("the lease to be parked", () => host.desk.held().jobs === 0);
  await host.served.close();
  await until("the run to have its slot", run.hasSlot);
  await assert.doesNotReject(run.done);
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

test("a wait that its signal ends withdraws the ask, so the parked lease's cores are booked again", async () => {
  const host = await parkedHost();
  const ending = new AbortController();
  const taking = takeFor(host, ending.signal);
  await until("the lease to be parked", () => host.desk.held().jobs === 0);
  ending.abort();
  await assert.rejects(taking, { name: "AbortError" });
  await until("the lease to be booked again", () => host.desk.held().jobs === 8);
  assert.deepEqual(waitersIn(host.directory), []);
});
