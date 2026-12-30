/**
 * HOW MANY SUITES GO AT ONCE FOLLOWS THE HOST (HEY-552): real runs, each asking a served made-up job server for its lease as `budget run` does and then taking a slot, in a private slot folder. Never the host's
 * board or slots.
 */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { needsProc } from "../../lib/test-runs/needs-proc.ts";
import { holdSuiteSlot } from "../../suite-slots/suite-slot-hold-program.ts";
import { IDLE_ENDS_LOG, NAMED_RUN, SLOT_ENV } from "../../suite-slots/suite-slot-record/slot-folder.ts";
import { runUnderSlot } from "../../suite-slots/suite-slots-program.ts";
import { closedAfter, madeUpDesk, socketStateDirectory } from "../../ticket-mode/jobserver/desk.test.support.ts";
import type { JobserverClient } from "../../ticket-mode/jobserver/index.types.ts";
import { jobserverSocket, serveJobserver } from "../../ticket-mode/jobserver/socket.ts";
import { connectJobserver } from "../../ticket-mode/jobserver/socket/client.ts";
import { environment, freshIn, killAll, logRows, overruns, until, waitsFor } from "../slot-ceiling/slot-ceiling.test.support.ts";
import type { Asked, Board, End, NamedEnd, Running, Suite } from "./suite-admission.e2e.types.ts";
import { noBoard, pressureOn } from "./suite-board.test.support.ts";

const SKIP = { skip: needsProc() };

const GB = 1024 ** 3;
const HOLD = fileURLToPath(new URL("../../suite-slots/suite-slot-hold-program.ts", import.meta.url));
const NAMED_ARGV = ["node", "rstest", "run", "src/lib/attempt.test.ts"];

const scratch = temporaryDirectoryForFile("suite-admission-");
const fresh = freshIn(scratch);
const started: ChildProcess[] = [];
after(() => killAll(started, scratch));

/** A made-up desk on a served socket, a slot folder, and runs that ask it. */
async function board(): Promise<Board> {
  const state = socketStateDirectory();
  const hostFile = join(fresh("host"), "host.json");
  writeFileSync(hostFile, JSON.stringify({ stateDir: state }));
  const made = madeUpDesk();
  const socket = jobserverSocket(state);
  const served = await serveJobserver(socket, made.desk);
  closedAfter(() => served.close());
  const ends: End[] = [];
  closedAfter(async () => { for (const end of ends) await end(); });
  return { ...made, ...pressureOn(made), slots: fresh("slots"), hostFile, socket, order: [], ends };
}

const slotFiles = (directory: string): string[] => readdirSync(directory).filter((name) => /^slot-\d+\.lock$/.test(name)).toSorted((a, b) => a.localeCompare(b));

test("with room for three, three suites run at once", async () => {
  const host = await board();
  const all = [await running(host, "a", 2), await running(host, "b", 2), await running(host, "c", 2)];
  assert.ok(all.every((each) => each.isRunning()));
  assert.deepEqual(slotFiles(host.slots), ["slot-0.lock", "slot-1.lock", "slot-2.lock"]);
});

test("with no memory for a third, it waits, says what for, and holds no slot and no cores; it starts when there is room", async () => {
  const host = await board();
  const [first, second] = [await running(host, "a", 8), await running(host, "b", 8)];
  const third = suite(host, "c", 12);
  await until("the third to be told why it waits", () => third.waits.length > 0);
  assert.match(third.waits[0], /memory/);
  assert.equal(third.isRunning(), false);
  assert.equal(slotFiles(host.slots).length, 2);
  assert.equal(host.desk.leases().some((lease) => lease.pid === third.pid), false);
  await first.end();
  await second.end();
  await until("the third to run", third.isRunning);
});

test("under pressure none starts", async () => {
  const host = await board();
  host.block();
  const all = [await queued(host, "a"), await queued(host, "b"), await queued(host, "c")];
  assert.equal(all.some((each) => each.isRunning()), false);
  assert.deepEqual(slotFiles(host.slots), []);
  assert.equal(host.desk.held().jobs, 0);
  host.open();
  for (const [index, each] of all.entries()) await takeTurn(host, each, index);
});

test("suites are served first asked, first served", async () => {
  const host = await board();
  host.block();
  const all = [await queued(host, "a"), await queued(host, "b"), await queued(host, "c")];
  host.open();
  for (const [index, each] of all.entries()) await takeTurn(host, each, index);
  assert.deepEqual(host.order, ["a", "b", "c"]);
});

test("a run of a few named test files never waits for a suite: it starts and takes no slot while suites wait", SKIP, async () => {
  const host = await board();
  host.block();
  const waiting = suite(host, "a", 1);
  await until("the suite to be told it waits", () => waiting.waits.length > 0);
  const environment_: Record<string, string | undefined> = { ...environment(host.slots), ...noBoard() };
  const release = await holdSuiteSlot({ label: "named", argv: NAMED_ARGV, env: environment_, dir: host.slots, platform: "linux", write: () => {} });
  assert.equal(environment_[SLOT_ENV], NAMED_RUN);
  assert.equal(waiting.isRunning(), false);
  assert.deepEqual(slotFiles(host.slots), []);
  await release();
  assert.equal(environment_[SLOT_ENV], undefined);
});

/**
 * A suite named `name` of `host` with `gigabytes`, once it runs. Suites that start at one moment all try the same slot first, and each that loses starts a shell more for the next one: how many depends on the
 * machine's speed, so a case starts them one after the other.
 */
async function running(host: Board, name: string, gigabytes: number): Promise<Suite> {
  const each = suite(host, name, gigabytes);
  await until(`${name} to run`, each.isRunning);
  return each;
}

/** A suite named `name` of `host` that the desk has told to wait, asked a second after the one before. */
async function queued(host: Board, name: string): Promise<Suite> {
  const { world } = host;
  world.now += 1000;
  const each = suite(host, name, 20);
  await until(`${name} to be told it waits`, () => each.waits.length > 0);
  return each;
}

/** Check that `each`, the suite at `index` of those that asked, is the next of `host` to start, and end it. */
async function takeTurn(host: Board, each: Suite, index: number): Promise<void> {
  await until("its turn", () => host.order.length > index);
  assert.deepEqual(host.order, ["a", "b", "c"].slice(0, index + 1));
  await each.end();
}

/** A suite named `name` of `host`: it asks for `gigabytes`, and once the desk grants them runs in a slot until it is ended. */
function suite(host: Board, name: string, gigabytes: number): Suite {
  const { world, ends, slots } = host;
  const pid = 101 + ends.length;
  world.units[pid] = `agent-org-run-HEY_${pid}`;
  const [release, ran] = ["release", "ran"].map((file) => join(slots, `${name}.${file}`));
  const waits: string[] = [];
  const running: Running = {};
  const granted = run(host, { pid, name, gigabytes, release, ran, waits, running });
  void markHandled(granted);
  const end = async (): Promise<void> => {
    writeFileSync(release, "");
    if (running.status === undefined) return;
    await running.status;
    const client = await granted;
    client.close();
  };
  ends.push(end);
  return { pid, waits, end, isRunning: () => existsSync(ran) };
}

/** Wait for `granted`, so that a run that is never granted is no unhandled rejection. */
async function markHandled(granted: Promise<unknown>): Promise<void> {
  await Promise.allSettled([granted]);
}

/** Ask the desk of `host` for the lease of the run `asking`, as `budget run` does, then run its command in a slot, and note when it has started. Answers the connection that holds the lease. */
async function run(host: Board, asking: Asked): Promise<JobserverClient> {
  const { pid, name, gigabytes, release, ran, waits, running } = asking;
  const client = await connectJobserver(host.socket);
  const answer = await client.acquire({ pid, name, jobs: 3, memoryBytes: gigabytes * GB, suite: true, wide: true, wait: true }, (reason) => { waits.push(reason); });
  assert.ok(answer.ok, JSON.stringify(answer));
  const environment_ = { ...environment(host.slots), ATOMAUT_HOST: host.hostFile, ATOMAUT_TICKET_HOST: undefined, ATOMAUT_BUDGET_RUN: `${pid}:${name}` };
  running.status = runUnderSlot({ command: "sh", args: ["-c", `touch "$1"; ${waitsFor("$0")}`, release, ran], dir: host.slots, env: environment_, label: name, pollMs: 20, write: () => {}, output: "ignore" });
  await until(`${name} to start`, () => existsSync(ran));
  host.order.push(name);
  return client;
}

/**
 * A process in the slot folder `directory` that does what an rstest config of a named-file run does, with `limits` on it, and then sleeps, in `variables` over the usual environment. Answers how it ended, with all
 * it and the watch behind it wrote to stderr: that watch shares it, so the answer comes once both have ended.
 */
async function namedRun(directory: string, limits: Readonly<Record<string, number>>, variables: NodeJS.ProcessEnv = {}): Promise<NamedEnd> {
  const script = join(directory, "named.mjs");
  writeFileSync(script, `
import { holdSuiteSlot } from ${JSON.stringify(pathToFileURL(HOLD).href)};
await holdSuiteSlot({ label: "named", argv: ${JSON.stringify(NAMED_ARGV)}, ...${JSON.stringify(limits)} });
setTimeout(() => {}, 60_000);
`);
  const run = spawn(process.execPath, [script], { env: { ...environment(directory), ...variables }, stdio: ["ignore", "ignore", "pipe"] });
  started.push(run);
  const written: string[] = [];
  run.stderr.setEncoding("utf8").on("data", (text: string) => { written.push(text); });
  return await new Promise((done) => run.once("close", (code, signal) => done({ pid: run.pid, code, signal, stderr: written.join("") })));
}

/** What a failed assertion says of a run that ended with `code` or `signal` and wrote `stderr`. */
const endMessage = ({ code, signal, stderr }: NamedEnd): string => `the run ended with code ${code} and signal ${signal}; its stderr:\n${stderr}`;

/** The process and the slot of each line of the end log `rows`. */
const endedRuns = (rows: string[][]): string[][] => rows.map((fields) => [fields[1], fields[3]]);

test("a run of named files is still ended at the ceiling", { timeout: 30_000, skip: needsProc() }, async () => {
  const directory = fresh("ceiling");
  const end = await namedRun(directory, { maxHoldMs: 2000, graceMs: 500 });
  assert.notEqual(end.signal, null, endMessage(end));
  assert.deepEqual(endedRuns(overruns(directory)), [[String(end.pid), NAMED_RUN]], endMessage(end));
});

test("a run of named files that does nothing is still ended", { timeout: 30_000, skip: needsProc() }, async () => {
  const directory = fresh("idle");
  const end = await namedRun(directory, { idleMs: 2000, graceMs: 500 });
  assert.notEqual(end.signal, null, endMessage(end));
  assert.deepEqual(endedRuns(logRows(directory, IDLE_ENDS_LOG)), [[String(end.pid), NAMED_RUN]], endMessage(end));
});

test("a run of named files that is refused at its start says its code and why", { timeout: 30_000 }, async () => {
  const bin = fresh("bin");
  writeFileSync(join(bin, "ionice"), '#!/bin/sh\necho "stub ionice refuses" >&2; exit 1\n', { mode: 0o755 });
  const end = await namedRun(fresh("refused"), {}, { PATH: `${bin}${delimiter}${process.env.PATH}` });
  assert.deepEqual([end.code, end.signal], [1, null], endMessage(end));
  assert.match(endMessage(end), /code 1 and signal null[\s\S]*`ionice` failed \(stub ionice refuses\)/);
});
