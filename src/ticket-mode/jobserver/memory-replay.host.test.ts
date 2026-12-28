/**
 * HEY-249, ON THE HOST: a reading and a trace map with real memory. Free memory stays above 3 GB, the board on this host answers, nothing is OOM-killed, and the map is put off while the reading holds the memory.
 * Run with ATOMAUT_HOST_TESTS=1 on a Linux host with PSI, a user systemd bus, at least 12 GB available and a board on 127.0.0.1:4747. It takes about 3 minutes and fills most of the memory the host has to give.
 *
 * THE JOBSERVER UNDER TEST IS THIS BRANCH'S, on a socket in a state directory of its own, over a slice of its own: it holds and touches no real run. Each stand-in is the first thing the kernel would kill, and ends by itself.
 */
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { totalmem } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { waitForQuiet } from "../../../scripts/host-tests/wait-for-quiet-program.ts";
import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { leaseTrace, recordPeak } from "../../trace/reports/memory-share.ts";
import type { TraceShareDependencies } from "../../trace/reports/memory-share.types.ts";
import { RUNS_CGROUP_ENV } from "../host-memory/reading.ts";
import { liveSampleSeams } from "../host-pressure/sample.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { BYTES_PER_GB, gigabytes } from "./budget.ts";
import { connectJobserver } from "./client.ts";
import type { Ending, ReadingOn, Seen, Stand, Stopper, Test } from "./memory-replay.host.types.ts";
import { Jobserver } from "./service.ts";
import { jobserverSocket } from "./socket.ts";

const PARENT_SLICE = "agent-org-hosttest.slice";
const BOARD_URL = "http://127.0.0.1:4747/";
const BOARD_ANSWER_MS = 2000;
const BOARD_EVERY_S = 5;
const LEAST_AVAILABLE = 3 * BYTES_PER_GB;
const UNSAFE_AVAILABLE = 2.5 * BYTES_PER_GB;
const NEEDED_AT_START = 12 * BYTES_PER_GB;
const READER_BYTES = 3.2 * BYTES_PER_GB;
const READERS = 8;
const MAP_BYTES = 2.9 * BYTES_PER_GB;
const WAIT_MS = 120_000;

/** The kernel's reading of how busy the disk is, and how many looks a lease waits for it to be quiet: two minutes of them. The jobserver rightly lets nothing start while the disk is pressed. */
const DISK_PRESSURE = "/proc/pressure/io";
const QUIET_LOOKS = 24;

/** 64 MB every 250 ms up to the bytes of its argument, each written so the kernel holds it. It ends by itself after five minutes, and asks the kernel to kill it before anything else. */
const ALLOCATOR = `
const { writeFileSync } = require("node:fs");
writeFileSync("/proc/self/oom_score_adj", "1000");
const target = Number(process.argv[1]);
const step = 64 * 1024 * 1024;
const held = [];
setInterval(() => { if (held.length * step < target) held.push(Buffer.alloc(Math.min(step, target - held.length * step), 1)); }, 250);
setTimeout(() => process.exit(0), 300000);
`;

const available = (): number => meminfo("MemAvailable");
/**
 * The bytes /proc/meminfo gives for one of its lines.
 * @param name the line's name, such as MemAvailable
 */
function meminfo(name: string): number {
  const line = new RegExp(String.raw`^${name}:\s+(\d+)`, "m");
  const found = present(line.exec(readFileSync("/proc/meminfo", "utf8")), "the meminfo line with the given name");
  return Number(found[1]) * 1024;
}
/** How many processes the kernel has killed for want of memory. */
function oomKills(): number {
  const vmstat = readFileSync("/proc/vmstat", "utf8");
  return Number(present(/^oom_kill (\d+)$/m.exec(vmstat), "the oom kill count in vmstat")[1]);
}
const systemctl = (...commandArguments: string[]): void => void execFileSync("systemctl", ["--user", ...commandArguments]);

/** Why this test cannot run here, or false. */
function whyNot(): string | false {
  if (process.env.ATOMAUT_HOST_TESTS !== "1") return "it makes real systemd scopes and fills memory: set ATOMAUT_HOST_TESTS=1 to run it";
  return available() >= NEEDED_AT_START ? false : `it needs ${gigabytes(NEEDED_AT_START)} available`;
}

/** Look at memory every second and at the board every fifth, keeping it in `seen` and ending the stand-ins with `end` when memory is nearly gone. Returns what stops the watch. */
function watch(seen: Seen, end: Ending): Stopper {
  let second = 0;
  const timer = setInterval(() => {
    seen.available.push(available());
    if (present(seen.available.at(-1), "the last available memory reading") < UNSAFE_AVAILABLE) end();
    if (second++ % BOARD_EVERY_S === 0) void askBoard(seen);
  }, 1000);
  return () => clearInterval(timer);
}


/** Ask the board for its page, and keep how long it took in `seen`. */
async function askBoard(seen: Seen): Promise<void> {
  const from = Date.now();
  const reply = await reachBoard(seen);
  if (reply !== null) await reply.arrayBuffer();
  seen.answerMs.push(Date.now() - from);
}

/** The board's answer to the request for its page, or null when it cannot be reached, which is kept in `seen`. */
async function reachBoard(seen: Seen): Promise<Response | null> {
  try {
    return await fetch(BOARD_URL, { signal: AbortSignal.timeout(BOARD_ANSWER_MS) });
  } catch (error) {
    seen.unanswered.push((error as Error).message);
    return null;
  }
}

/** What the scope at `directory` holds. */
const held = (directory: string): number => Number(readFileSync(join(directory, "memory.current"), "utf8"));

/** The reading under the lease the jobserver on `client` gives it: its stand-in of the jobs it was cut to, in `slice`, named with `stamp`, told to `context`. */
async function startReading(context: TestContext, { client, slice, stamp }: ReadingOn) {
  const scope = `agent-org-run-HOSTTEST_1-${stamp}.scope`;
  const answer = await client.acquire({ pid: process.pid, name: "replay-reading", jobs: READERS, minJobs: 1, memoryBytes: READERS * READER_BYTES, scope }, () => {});
  assert.ok(answer.ok, answer.ok ? "" : answer.reason);
  const { jobs } = answer.lease;
  context.diagnostic(`reading: ${jobs} of ${READERS} jobs, ${gigabytes(answer.lease.memoryBytes)}, with ${gigabytes(available())} available`);
  const running = await standIn(slice, scope, jobs * READER_BYTES);
  await until("the reading has grown", () => held(running.directory) >= jobs * READER_BYTES);
  return { ...running, lease: answer.lease.id };
}

/** A stand-in of `bytes` in the scope `unit` of `slice`, once it is in it, with the cgroup directory of the slice. */
async function standIn(slice: string, unit: string, bytes: number): Promise<Stand> {
  const child = spawn("systemd-run", ["--user", "--scope", "--quiet", `--slice=${slice}`, `--unit=${unit}`, "-p", "MemorySwapMax=0", "--", process.execPath, "-e", ALLOCATOR, String(Math.round(bytes))], { stdio: "ignore" });
  const cgroup = (): string => present(/^0::(.*)$/m.exec(readFileSync(`/proc/${child.pid}/cgroup`, "utf8")), "the cgroup path of the stand-in process")[1];
  await until(`${unit} has its process`, () => cgroup().endsWith(`/${unit}`));
  return { child, directory: join("/sys/fs/cgroup", cgroup()) };
}

/** Wait until `isMet` holds, and fail naming `what` when it never does. */
async function until(what: string, isMet: Test): Promise<void> {
  for (const deadline = Date.now() + WAIT_MS; !isMet(); await sleep(500)) assert.ok(Date.now() < deadline, `${what}: not within ${WAIT_MS / 1000} s`);
}

/** The estimate of a host whose board under test is silent. */
const silentLocal = async () => ({ jobs: 0, memoryBytes: 0, state: null, reason: "the board under test is silent" });

/** The trace's way to the jobserver at `stateDirectory`, with the map measured at its size. */
function traceDependencies(stateDirectory: string): TraceShareDependencies {
  const file = join(stateDirectory, "trace-memory.json");
  recordPeak("map", MAP_BYTES, { file, now: Date.now() });
  return { env: {}, pid: process.pid, now: Date.now, totalBytes: totalmem(), file, seams: { connect: () => connectJobserver(jobserverSocket(stateDirectory)), local: silentLocal, err: () => {} } };
}

test("HEY-249: a reading and a trace map leave the host above 3 GB with its board answering, and the map waits its turn", { skip: whyNot(), timeout: 10 * 60_000 }, async (context) => {
  const stamp = Date.now();
  const slice = `agent-org-hosttest-${stamp}.slice`;
  const children: ChildProcess[] = [];
  const end = (): void => { for (const child of children) child.kill("SIGKILL") };
  const seen: Seen = { available: [available()], answerMs: [], unanswered: [] };
  const killedBefore = oomKills();
  context.diagnostic(`start: ${gigabytes(available())} of ${gigabytes(meminfo("MemTotal"))} available, ${gigabytes(meminfo("SwapTotal") - meminfo("SwapFree"))} swap used`);
  const stopWatching = watch(seen, end);
  const stateDirectory = temporaryDirectory("replay-", "/tmp");
  const probe = await standIn(slice, `agent-org-run-HOSTTEST_0-${stamp}.scope`, 0);
  children.push(probe.child);
  const jobserver = new Jobserver({ stateDir: stateDirectory, log: (line) => context.diagnostic(line), keys: () => ({ queue: emptyQueue(1), clones: [], plans: false }), seams: liveSampleSeams({ [RUNS_CGROUP_ENV]: join(probe.directory, "..") }) });
  context.after(async () => {
    stopWatching();
    end();
    await jobserver.close();
    systemctl("stop", slice, PARENT_SLICE);
  });
  await jobserver.start();
  const client = await connectJobserver(jobserverSocket(stateDirectory));
  await waitForQuiet(DISK_PRESSURE, QUIET_LOOKS);
  const reading = await startReading(context, { client, slice, stamp });
  children.push(reading.child);
  await sleep(10_000);

  const dependencies = traceDependencies(stateDirectory);
  const early = await leaseTrace("trace-publish", dependencies);
  assert.ok("putOff" in early, "the map is put off while the reading holds the memory");
  context.diagnostic(`map put off with ${gigabytes(available())} available: ${early.putOff}`);

  reading.child.kill("SIGKILL");
  await client.release(reading.lease);
  client.close();
  await sleep(10_000);
  await waitForQuiet(DISK_PRESSURE, QUIET_LOOKS);
  const late = await leaseTrace("trace-publish", dependencies);
  assert.ok("close" in late, "putOff" in late ? late.putOff : "");
  context.diagnostic(`map granted with ${gigabytes(available())} available`);
  const map = await standIn(slice, `agent-org-run-HOSTTEST_2-${stamp}.scope`, MAP_BYTES);
  children.push(map.child);
  await until("the map has grown", () => held(map.directory) >= MAP_BYTES);
  await sleep(10_000);
  late.close();
  stopWatching();

  const lowest = Math.min(...seen.available);
  context.diagnostic(`lowest available ${gigabytes(lowest)} over ${seen.available.length} looks; the board's slowest of ${seen.answerMs.length} answers ${Math.max(...seen.answerMs)} ms; oom_kill ${killedBefore} before, ${oomKills()} after`);
  assert.ok(lowest > LEAST_AVAILABLE, `lowest ${gigabytes(lowest)}`);
  assert.deepEqual(seen.unanswered, []);
  assert.equal(oomKills(), killedBefore);
});
