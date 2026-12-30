/** HEY-575: a check under a `budget run` parks its lease for an ask of the board that has waited long, and takes a slot again, which books it, before it closes that connection */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { present } from "../lib/present.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { holdSuiteSlot } from "../suite-slots/suite-slot-hold-program.ts";
import { SLOT_DIR_ENV, SLOT_ENV } from "../suite-slots/suite-slots-program.ts";
import { asked as askedOf, closedAfter, madeUpDesk } from "../ticket-mode/jobserver/desk.test.support.ts";
import { jobserverSocket, serveJobserver } from "../ticket-mode/jobserver/socket.ts";
import { connectJobserver } from "../ticket-mode/jobserver/socket/client.ts";
import { readLines, sendLine } from "../ticket-mode/jobserver/socket/lines.ts";
import { leaseOf, slotOf } from "./host-share/give-way-board.ts";
import { assertLines, bareRepository, checked, faultsFile, restoreAfterEach } from "./own-forms.e2e.test.support.ts";

const skip = process.platform !== "linux" && "suite slots are taken on Linux only";
restoreAfterEach("CI", SLOT_ENV, SLOT_DIR_ENV, "ATOMAUT_HOST", "ATOMAUT_BUDGET_RUN", "ATOMAUT_BUDGET_JOBS");

/** A board with one ask that has waited 100 seconds until a lease is parked: `asked` is what it was asked, and which parking connection closed, by operation, process and connection. */
function fakeBoard() {
  const asked: string[] = [];
  let connections = 0;
  let isParked = false;
  const server = createServer((socket: Socket) => {
    const at = (connections += 1);
    socket.once("close", () => void (asked.includes(`park of 4242 on ${at}`) && asked.push(`close of 4242 on ${at}`)));
    readLines(socket, (message) => {
      const op = String(message?.op);
      if (op !== "budget") asked.push(`${op} of ${String(message?.pid)} on ${at}`);
      isParked ||= op === "park";
      sendLine(socket, { ok: true, budget: {}, waiting: isParked ? [] : [{ name: "a long ask", unit: null, since: 1, waitedMs: 100_000, reason: "no cores" }] });
    });
  });
  return { asked, server };
}

const listening = async (server: Server, path: string): Promise<void> => new Promise((done) => void server.listen(path, done));

/** A state directory under `/tmp`: a socket path holds 107 bytes, and a test's own temporary directory is longer than that. */
const shortStateDirectory = (): string => temporaryDirectory("bc-board-", "/tmp");

test("HEY-575: a long ask of the board is given the lease, and the slot is asked for again before the parking connection closes", { skip, timeout: 60_000 }, async () => {
  delete process.env.CI;
  Reflect.deleteProperty(process.env, SLOT_ENV);
  process.env[SLOT_DIR_ENV] = temporaryDirectory("break-check-slots-");
  const state = shortStateDirectory();
  const host = join(state, "host.json");
  writeFileSync(host, JSON.stringify({ stateDir: state }));
  const { asked, server } = fakeBoard();
  await listening(server, jobserverSocket(state));
  const root = bareRepository({ "value.mjs": "export const value = 1;\n", "faults.json": faultsFile([["two", "value.mjs", "1", "2"]]) });
  const argv = ["--faults", "faults.json", "--", "node", "-e", "import('./value.mjs').then(({ value }) => process.exit(value === 1 ? 0 : 1))"];
  const environment = { ATOMAUT_HOST: host, ATOMAUT_BUDGET_RUN: "4242:made-up", ATOMAUT_BUDGET_JOBS: "1" };
  Object.assign(process.env, environment);
  const { report } = await checked(root, argv, { environment });
  server.close();
  while (asked.every((each) => !each.startsWith("close"))) await sleep(20);
  assert.deepEqual(asked.map((each) => each.split(" on ", 1)[0]), ["suite of 4242", "park of 4242", "suite of 4242", "close of 4242"]);
  assertLines(report, "break-check: gives way to a long ask", "It gave way to other runs once", "1 faults, 1 tried, 1 caught");
});

test("HEY-575: the job server books a parked lease again as the slot is taken, before the parking connection closes", { skip, timeout: 60_000 }, async () => {
  const { path, mine } = await hostWithLease();
  const slot = slotOf(await holdSuiteSlot({ label: "break-check" }));
  const lease = leaseOf(process.pid, async () => connectJobserver(path), () => false);
  await slot.release();
  assert.equal(await lease.park(), true);
  assert.equal(mine().jobs, 0, "CONTROL: the lease is parked");
  await slot.take(new AbortController().signal);
  assert.deepEqual({ jobs: mine().jobs, parked: mine().parked }, { jobs: 8, parked: undefined });
  lease.drop();
  await slot.release();
});

/** A made-up desk on a served socket, where this process holds a lease of 8 cores and takes its slots in a folder of the test's own. */
async function hostWithLease() {
  const state = shortStateDirectory();
  const host = join(state, "host.json");
  writeFileSync(host, JSON.stringify({ stateDir: state }));
  const { desk, world } = madeUpDesk();
  world.units[process.pid] = "agent-org-run-HEY_1";
  const served = await serveJobserver(jobserverSocket(state), desk);
  closedAfter(() => served.close());
  askedOf(desk, { pid: process.pid, jobs: 8, name: "check" });
  delete process.env.CI;
  Reflect.deleteProperty(process.env, SLOT_ENV);
  Object.assign(process.env, { [SLOT_DIR_ENV]: temporaryDirectory("break-check-slots-"), ATOMAUT_HOST: host, ATOMAUT_BUDGET_RUN: `${process.pid}:check` });
  return { path: jobserverSocket(state), mine: () => present(desk.leases().find((each) => each.pid === process.pid), "the lease of this test process") };
}
