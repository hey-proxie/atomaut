/**
 * A COMMAND INSIDE `budget run` THAT HAS TO WAIT FOR A SUITE SLOT DOES NOT KEEP THE CORES (HEY-506): a real socket and desk over a made-up host, a private slot folder with
 * both slots held, and this process standing for the `budget run` that holds a lease. Never the host's board or slots.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { lockFileOf } from "../../suite-slots/suite-slot-record.ts";
import { runUnderSlot } from "../../suite-slots/suite-slots-program.ts";
import { holdSuiteSlot } from "../../suite-slots/suite-slot-hold-program.ts";
import { environment, freshIn, killAll, until } from "../../packaging/slot-ceiling/slot-ceiling.test.support.ts";
import { asked, closedAfter, madeUpDesk, socketStateDirectory } from "./desk.test.support.ts";
import { connectJobserver } from "./client.ts";
import { jobserverSocket, serveJobserver } from "./socket.ts";

const scratch = temporaryDirectoryForFile("suite-parking-");
const fresh = freshIn(scratch);
const started: ReturnType<typeof spawn>[] = [];
after(() => killAll(started, scratch));

/** A private slot folder with both slots held, and how to free them. */
async function fullSlots() {
  const directory = fresh("slots");
  mkdirSync(directory, { recursive: true });
  const lockers = [0, 1].map((index) => spawn("flock", [lockFileOf(directory, index), "sleep", "60"], { stdio: "ignore", detached: true }));
  started.push(...lockers);
  await until("the lock files of both slots", () => [0, 1].every((index) => existsSync(lockFileOf(directory, index))));
  const free = (): void => {
    for (const locker of lockers) process.kill(-locker.pid!, "SIGKILL");
  };
  return { directory, free };
}

test("while a check waits for a slot the budget shows none of its cores booked, and they are booked again before it goes on", async () => {
  const state = socketStateDirectory();
  const host = join(scratch, "host.json");
  writeFileSync(host, JSON.stringify({ stateDir: state }));
  const { desk, world } = madeUpDesk();
  world.units[process.pid] = "agent-org-run-HEY_1";
  const served = await serveJobserver(jobserverSocket(state), desk);
  closedAfter(() => served.close());
  asked(desk, { pid: process.pid, jobs: 8, name: "check" });
  const slots = await fullSlots();
  const marker = join(scratch, "went-on");
  const said: string[] = [];
  const run = runUnderSlot({
    command: "touch", args: [marker], dir: slots.directory, env: { ...environment(slots.directory), ATOMAUT_HOST: host, ATOMAUT_BUDGET_RUN: `${process.pid}:check` }, pollMs: 50,
    write: (text) => {
      said.push(text);
    }, output: "ignore",
  });
  await until("the lease to be parked", () => desk.held().jobs === 0);
  const other = asked(desk, { pid: 2, jobs: 12, name: "other" }).answers[0]!;
  assert.equal(other.ok, true);
  slots.free();
  await until("the run to wait for its cores", () => said.some((text) => text.includes("waits for the cores it gave back")));
  assert.equal(existsSync(marker), false);
  desk.release(other.ok ? other.lease.id : "");
  assert.equal(await run, 0);
  assert.equal(existsSync(marker), true);
  assert.equal(desk.leases()[0]!.jobs, 8);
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
