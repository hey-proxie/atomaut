/** HEY-143: the instance's jobserver looks at the host, serves its socket, learns peaks, and never stops the instance */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { present } from "../../lib/present.ts";
import type { LimitsLook } from "../cpu-limits/limits.types.ts";
import { admit } from "../host-pressure/admission.ts";
import { loadPeaks } from "../host-pressure/peaks.ts";
import type { SampleSeams } from "../host-pressure/sample.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { shareOf } from "./budget-share.ts";
import { connectJobserver, JobserverUnreachable } from "./client.ts";
import { closedAfter, socketStateDirectory, UNIT_A, UNIT_B, until } from "./desk.test.support.ts";
import type { Ask } from "./index.types.ts";
import { isProcessLive, Jobserver, serviceOfProcess, unitOfProcess } from "./service.ts";
import type { Alive, Host } from "./service.types.ts";
import { jobserverSocket } from "./socket.ts";

const ENTRY = { phase: "running", ticket: { key: "HEY-1", description: "", projectSummary: "github.com/me/atomaut", labels: [{ name: "Feature" }] } } as unknown as Entry;
const QUEUE = { entries: [ENTRY] } as unknown as Queue;

/** What a second run of a command is given on a host of `cores`, after a first run of it, under another name, peaked at 5 GB. */
async function secondRunBytes(cores: number): Promise<number> {
  const scope = `${UNIT_A}-cmd-2.scope`;
  const host = { some: 0, scopes: {} as Record<string, number>, clock: 0, cores };
  const { jobserver, stateDirectory } = made(host);
  await jobserver.start();
  closedAfter(() => jobserver.close());
  const client = await connectJobserver(jobserverSocket(stateDirectory));
  closedAfter(() => client.close());
  const first = await client.acquire({ pid: 1, name: "first", command: "o/r:.:abc", scope }, () => {});
  assert.ok(first.ok);
  host.scopes = { [scope]: 5 * 1024 ** 3 };
  await jobserver.tick();
  host.scopes = {};
  await jobserver.tick();
  await client.release(first.lease.id);
  const second = await client.acquire({ pid: 1, name: "second", command: "o/r:.:abc" }, () => {});
  assert.ok(second.ok);
  return second.lease.memoryBytes;
}

/** A jobserver over `host` that keeps its socket and peaks in `stateDirectory` and asks `isAlive` of a process, and what it logs. */
const keysOfQueue = () => ({ queue: QUEUE, clones: ["atomaut"], plans: false });

/** A `/proc` cgroup file that says `path`, for a process. */
const cgroup = (path: string) => () => `0::${path}\n`;

function made(host: Host, stateDirectory: string = socketStateDirectory(), isAlive: Alive = () => true) {
  const logged: string[] = [];
  const jobserver = new Jobserver({ stateDir: stateDirectory, keys: keysOfQueue, log: (line) => { logged.push(line); }, seams: seams(host), unitOf: () => UNIT_A, isAlive, settleMs: 0 });
  return { jobserver, logged, stateDirectory };
}

/** The reads of the machine `host`. */
function seams(host: Host): SampleSeams {
  return { ...cgroups(host), ...figures(host), pressure: async () => psiOf(host) };
}

/** The slice and its scopes, as `host` has them. */
const cgroups = (host: Host): Pick<SampleSeams, "sliceDir" | "list" | "read"> => ({
  sliceDir: async () => "/slice",
  list: async () => Object.keys(host.scopes),
  read: async (path) => {
    if (path.endsWith("memory.current")) return `${host.scopes[path.split("/", 3)[2]]}\n`;
    return path.endsWith("memory.stat") ? "anon 1\n" : "";
  },
});

/** The rest of what a sample reads of `host`. */
const figures = (host: Host): Pick<SampleSeams, "meminfo" | "load" | "cores" | "freeBytes" | "now"> => ({
  meminfo: async () => "MemTotal: 32000000 kB\nMemAvailable: 24000000 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB\n",
  load: () => 1,
  cores: () => host.cores ?? 8,
  freeBytes: () => 1000,
  now: () => host.clock,
});

/** The pressure file of a host that stalls `some` percent. Throws when it is `broken`. */
function psiOf({ broken, some }: Host): string {
  if (broken) throw new Error("ENOENT: no /proc/pressure");
  return `some avg10=${some} avg60=0.00 avg300=0.00 total=0\n`;
}

test("HEY-143: the started jobserver serves its socket with the host as it was last looked at, and stops", async () => {
  const host = { some: 0, scopes: {}, clock: 0 };
  const { jobserver, stateDirectory } = made(host);
  await jobserver.start();
  closedAfter(() => jobserver.close());
  const client = await connectJobserver(jobserverSocket(stateDirectory));
  const [budgetOne, budgetTwo] = [await client.budget(1), await client.budget(1)];
  assert.deepEqual([budgetOne.state, budgetTwo.jobs], ["calm", 5]);
  host.some = 50;
  await jobserver.tick();
  const pressured = await client.budget(1);
  assert.equal(pressured.state, "pressure");
  assert.deepEqual([jobserver.view().budget.state, jobserver.view().runs], ["pressure", 1]);
  await jobserver.close();
  await assert.rejects(connectJobserver(jobserverSocket(stateDirectory)), JobserverUnreachable);
});

test("HEY-143: the view names the leases without their process or scope", async () => {
  const { jobserver, stateDirectory } = made({ some: 0, scopes: {}, clock: 5 });
  await jobserver.start();
  closedAfter(() => jobserver.close());
  const client = await connectJobserver(jobserverSocket(stateDirectory));
  closedAfter(() => client.close());
  const answer = await client.acquire({ pid: 1, name: "suite", jobs: 2, memoryBytes: 10 }, () => {});
  assert.ok(answer.ok);
  assert.deepEqual(jobserver.view().leases, [{ id: answer.lease.id, unit: UNIT_A, name: "suite", jobs: 2, memoryBytes: 10, at: 5 }]);
});

test("HEY-143: when a run's scopes are gone its peak is written under its kind, and a command's under its name", async () => {
  const run = `${UNIT_A}-1.scope`;
  const command = `${UNIT_A}-cmd-2.scope`;
  const host = { some: 0, scopes: { [run]: 1000 } as Record<string, number>, clock: 0 };
  const { jobserver, stateDirectory } = made(host);
  await jobserver.start();
  closedAfter(() => jobserver.close());
  const client = await connectJobserver(jobserverSocket(stateDirectory));
  closedAfter(() => client.close());
  await client.acquire({ pid: 1, name: "suite", jobs: 1, memoryBytes: 10, scope: command }, () => {});
  host.scopes = { [run]: 1000, [command]: 5000 };
  await jobserver.tick();
  host.scopes = {};
  await jobserver.tick();
  const peaks = loadPeaks(stateDirectory);
  assert.deepEqual(Object.keys(peaks).toSorted((a, b) => a.localeCompare(b)), ["cmd:suite", "run:worker:atomaut/Feature"]);
  assert.deepEqual([peaks["cmd:suite"][0].memoryBytes, peaks["run:worker:atomaut/Feature"][0].memoryBytes], [5000, 1000]);
  assert.deepEqual([peaks["cmd:suite"][0].jobs, peaks["run:worker:atomaut/Feature"][0].jobs], [1, undefined]);
});

test("HEY-143: a host that cannot be read is said once, and everything is then granted on a local estimate", async () => {
  const host = { some: 0, scopes: {}, clock: 0, broken: true };
  const { jobserver, logged, stateDirectory } = made(host);
  await jobserver.start();
  closedAfter(() => jobserver.close());
  await jobserver.tick();
  assert.deepEqual(logged, ["jobserver: the host's pressure cannot be read, so nothing is held back and each budget is a local estimate: ENOENT: no /proc/pressure"]);
  const client = await connectJobserver(jobserverSocket(stateDirectory));
  closedAfter(() => client.close());
  assert.deepEqual(await client.budget(1), { held: { jobs: 0, memoryBytes: 0, runs: 1, runCores: 1 }, jobs: 8, memoryBytes: 1000, state: null, reason: "no pressure figures on this host: local estimate" });
  const acquired = await client.acquire({ pid: 1, name: "n", jobs: 64 }, () => {});
  assert.ok(acquired.ok);
  host.broken = false;
  await jobserver.tick();
  host.broken = true;
  await jobserver.tick();
  assert.equal(logged.length, 2);
});

test("HEY-143: a socket that cannot be served is logged, and the jobserver starts all the same", async () => {
  const stateDirectory = socketStateDirectory();
  mkdirSync(jobserverSocket(stateDirectory));
  const { jobserver, logged } = made({ some: 0, scopes: {}, clock: 0 }, stateDirectory);
  await jobserver.start();
  closedAfter(() => jobserver.close());
  assert.match(logged[0], /^jobserver: its socket cannot be served, so each worker estimates its own budget: /);
  assert.equal(jobserver.view().budget.state, "calm");
});

test("HEY-143: a process is in the run its cgroup's scope is named after", () => {
  const slice = "/user.slice/user-1000.slice/user@1000.service/agent.slice/agent-org-runs.slice";
  assert.equal(unitOfProcess(5, cgroup(`${slice}/agent-org-run-HEY_1-123.scope`)), "agent-org-run-HEY_1");
  assert.equal(unitOfProcess(5, cgroup(`${slice}/agent-org-run-HEY_1-cmd-9.scope`)), "agent-org-run-HEY_1");
  for (const group of ["agent", "commands"]) assert.equal(unitOfProcess(5, cgroup(`${slice}/agent-org-run-HEY_1-123.scope/${group}`)), "agent-org-run-HEY_1", `HEY-612: in ${group}`);
  assert.equal(unitOfProcess(5, cgroup("/user.slice/session-3.scope")), null);
  assert.equal(unitOfProcess(5, () => { throw new Error("gone"); }), null);
});

test("HEY-249: a process is in the service its cgroup is named after, and never one of the board's own", () => {
  const manager = "/user.slice/user-1000.slice/user@1000.service";
  assert.equal(serviceOfProcess(5, cgroup(`${manager}/app.slice/a11ign-trace-ingest.service`)), "a11ign-trace-ingest.service");
  for (const own of ["herdr", "instance", "ui"]) assert.equal(serviceOfProcess(5, cgroup(`${manager}/app.slice/atomaut-${own}.service`)), null, own);
  assert.equal(serviceOfProcess(5, cgroup(`${manager}/app.slice/session-3.scope`)), null);
  assert.equal(serviceOfProcess(5, () => { throw new Error("gone"); }), null);
});

test("HEY-143: a process that lives is told from one that cannot be", () => {
  assert.equal(isProcessLive(process.ppid), true);
  assert.equal(isProcessLive(2 ** 30), false);
});

test("HEY-143: each look is handed on once judged, and the host's view has the level each service is held to", async () => {
  const host = { some: 50, scopes: {}, clock: 0 };
  const manager = "/sys/user.slice/user@1.service";
  let bookctx = 1024 ** 3;
  const looks: (string | undefined)[] = [];
  const tree: SampleSeams = { ...seams(host), sliceDir: async () => `${manager}/agent-org-runs.slice`,
    list: async (directory) => (directory === manager ? ["bookctx.service"] : []), read: async () => `${bookctx}\n` };
  const jobserver = new Jobserver({ stateDir: socketStateDirectory(), keys: () => ({ queue: QUEUE, clones: [], plans: false }), log: () => {}, seams: tree,
    onSample: async (_sample, state) => void looks.push(state?.state) });
  closedAfter(() => jobserver.close());
  await jobserver.tick();
  bookctx = 4 * 1024 ** 3;
  host.clock = 5000;
  await jobserver.tick();
  bookctx = 1024 ** 3;
  host.clock = 10_000;
  await jobserver.tick();
  assert.deepEqual(looks, ["pressure", "pressure", "pressure"]);
  const { sample } = jobserver.hostView();
  assert.ok(!("unavailable" in sample));
  assert.deepEqual(sample.services, [{ service: "bookctx.service", bytes: 1024 ** 3, recentBytes: 4 * 1024 ** 3 }]);
});

test("HEY-291: a restarted jobserver takes an elastic lease back on, drops it once its process is gone, and learns its peak over the most jobs it held", async () => {
  const command = `${UNIT_A}-cmd-2.scope`;
  const host = { some: 0, scopes: { [command]: 4000 } as Record<string, number>, clock: 0 };
  const stateDirectory = socketStateDirectory();
  let isAlive = true;
  const { jobserver } = made(host, stateDirectory, () => isAlive);
  await jobserver.start();
  closedAfter(() => jobserver.close());
  const client = await connectJobserver(jobserverSocket(stateDirectory));
  closedAfter(() => client.close());
  const ask = { pid: 1, name: "replay", at: 0, startedJobs: 1, perJobBytes: 10, scope: command };
  const retaken = await client.share({ ...ask, running: 4 });
  assert.deepEqual([retaken.ok && retaken.jobs, jobserver.view().leases.map((lease) => lease.jobs)], [4, [4]]);
  await jobserver.tick();
  await client.share({ ...ask, running: 0, jobs: 1 });
  assert.deepEqual(jobserver.view().leases.map((lease) => lease.jobs), [1]);
  await jobserver.tick();
  isAlive = false;
  host.scopes = {};
  await jobserver.tick();
  assert.deepEqual(jobserver.view().leases, []);
  assert.equal(loadPeaks(stateDirectory)["cmd:replay"][0].jobs, 4);
});

test("HEY-291: a share that is not of its kind is refused", async () => {
  const { jobserver, stateDirectory } = made({ some: 0, scopes: {}, clock: 0 });
  await jobserver.start();
  closedAfter(() => jobserver.close());
  const client = await connectJobserver(jobserverSocket(stateDirectory));
  closedAfter(() => client.close());
  const answer = await client.share({ pid: 1, name: "replay", at: 0, startedJobs: 1, perJobBytes: 10, running: -1 });
  assert.deepEqual(answer, { ok: false, reason: "running is not of its kind" });
});

test("HEY-291: the view says what a small lease could hold", async () => {
  const host = { some: 0, scopes: {}, clock: 0 };
  const { jobserver, stateDirectory } = made(host);
  await jobserver.start();
  closedAfter(() => jobserver.close());
  const client = await connectJobserver(jobserverSocket(stateDirectory));
  closedAfter(() => client.close());
  await client.share({ pid: 9, name: "replay", at: 0, startedJobs: 1, perJobBytes: 10, running: 1 });
  host.clock = 600_000;
  await jobserver.tick();
  assert.deepEqual(jobserver.view().leases.map((lease) => [lease.name, lease.couldHold, lease.heldMinutes]), [["replay", 5, 10]]);
});

/** Whether a worker's start is admitted on a host whose disk stalls while the board is the main cause of what `looks` says at each look, in order: "starts", or why it waits. */
async function startWhileDiskStalls(...looks: readonly (readonly "io"[])[]): Promise<string> {
  let own: readonly "io"[] = [];
  const pressure = async (resource: string): Promise<string> => ["some", "full"].map((kind) => `${kind} avg10=${resource === "io" ? 25 : 0} avg60=0.00 avg300=0.00 total=0\n`).join("");
  const jobserver = new Jobserver({ stateDir: socketStateDirectory(), keys: () => ({ queue: QUEUE, clones: ["atomaut"], plans: false }), log: () => undefined, seams: { ...seams({ some: 0, scopes: {}, clock: 0 }), pressure }, own: async () => own });
  for (own of looks) await jobserver.tick();
  const admitted = admit({ role: "worker", keys: [] }, jobserver.hostView(), { runs: 1, claims: [] });
  return "wait" in admitted ? admitted.brief : "starts";
}

test("HEY-274: a start is admitted on a host whose disk the board alone stalls, and waits on the same host when something else does", async () => {
  assert.equal(await startWhileDiskStalls(["io"]), "starts");
  assert.equal(await startWhileDiskStalls([]), "host under pressure");
});

test("HEY-274: a start held by a disk stall is admitted at the look that finds the board to be its cause", async () => {
  assert.equal(await startWhileDiskStalls([], ["io"]), "starts");
});

/** A jobserver of a host of 16 cores on `stateDirectory`, which keeps every ask for `settleMs`, with a run of process 1 and one of any other. */
async function startedOnSixteen(stateDirectory: string, settleMs: number): Promise<Jobserver> {
  const jobserver = new Jobserver({ stateDir: stateDirectory, keys: () => ({ queue: QUEUE, clones: [], plans: false }), log: () => {}, seams: { ...seams({ some: 0, scopes: {}, clock: 0 }), cores: () => 16 },
    unitOf: (pid) => (pid === 1 ? UNIT_A : UNIT_B), isAlive: () => true, settleMs });
  await jobserver.start();
  closedAfter(() => jobserver.close());
  return jobserver;
}

test("HEY-339: a restarted jobserver has a live run back on its ledger before it answers an ask, which gets none of the run's cores", async () => {
  const stateDirectory = socketStateDirectory();
  const connect = () => connectJobserver(jobserverSocket(stateDirectory));
  const before = await startedOnSixteen(stateDirectory, 0);
  const local = async () => assert.fail("the board answers");
  const share = await shareOf({ connect, local, err: () => {}, pause: () => sleep(10) }, { pid: 1, name: "replay", jobs: 8, memoryBytes: 100 });
  assert.ok("close" in share);
  closedAfter(() => share.close());
  await before.close();
  const after = await startedOnSixteen(stateDirectory, 300);
  const client = await connect();
  closedAfter(() => client.close());
  const answer = await client.acquire({ pid: 2, name: "next" }, () => {});
  assert.ok(answer.ok);
  assert.deepEqual(after.view().leases.map(({ name, jobs }) => [name, jobs]), [["replay", 8], ["next", answer.lease.jobs]]);
  assert.equal(answer.lease.jobs, 16 - 1 - 8 - 2, "the cores but the live run's token, the held lease and the reserve");
});

test("HEY-446: the jobserver works out what each scope used over its looks, and says the cores the runs hold", async () => {
  const host = { some: 0, scopes: { [`${UNIT_A}-1.scope`]: 4000 } as Record<string, number>, clock: 0 };
  let used = 0;
  const reads = seams(host);
  const busy: SampleSeams = { ...reads, read: async (path) => (path.endsWith("cpu.stat") ? `usage_usec ${used}\n` : reads.read(path)) };
  const jobserver = new Jobserver({ stateDir: socketStateDirectory(), keys: keysOfQueue, log: () => {}, seams: busy });
  closedAfter(() => jobserver.close());
  await jobserver.tick();
  const unread = jobserver.view().runCores;
  host.clock = 5000;
  used = 15_000_000;
  await jobserver.tick();
  assert.deepEqual([unread, jobserver.view().runs, jobserver.view().runCores], [1, 1, 3]);
});

test("HEY-467: a run's peak is learnt, and a second run of the same command under another --name is given it with 20% over, with 1 core free and with 8", async () => {
  for (const cores of [1, 8]) assert.equal(await secondRunBytes(cores), 6 * 1024 ** 3, `${cores} cores`);
});


test("HEY-477: once settled, a look hands the leases, the waiting asks and the sample to the limits", async () => {
  const host = { some: 0, scopes: {}, clock: 0 };
  const { jobserver, looks } = withLimits(host);
  await jobserver.tick();
  await jobserver.start();
  host.clock = 4999;
  await jobserver.tick();
  assert.equal(looks.length, 0);
  host.clock = 5000;
  await jobserver.tick();
  assert.deepEqual(looks.map(({ leases, waiting, sample }) => [leases.length, waiting, sample.at]), [[0, 0, 5000]]);
});

/** How many asks the limits are told of while a second ask, for `wanted`, waits behind one of 4 jobs on 8 cores and 24 GB. */
async function waitingToldOf(wanted: Pick<Ask, "jobs" | "memoryBytes">): Promise<number[]> {
  const { jobserver, looks, stateDirectory } = withLimits({ some: 0, scopes: {}, clock: 0 }, 0);
  await jobserver.start();
  const client = await connectJobserver(jobserverSocket(stateDirectory));
  closedAfter(() => client.close());
  await client.acquire({ pid: 1, name: "suite", jobs: 4, memoryBytes: 1024 ** 3 }, () => {});
  void client.acquire({ pid: 2, name: "check", wait: true, ...wanted }, () => {}).catch(() => {});
  await until(() => jobserver.waiting().length === 1);
  await jobserver.tick();
  return [jobserver.waiting().length, present(looks.at(-1), "the look handed to the limits").waiting];
}

/** A jobserver over `host` that keeps each look handed to the limits, settling for `settleMs`. */
function withLimits(host: Host, settleMs = 5000) {
  const looks: LimitsLook[] = [];
  const stateDirectory = socketStateDirectory();
  const jobserver = new Jobserver({ stateDir: stateDirectory, keys: keysOfQueue, log: () => {}, seams: seams(host), unitOf: () => UNIT_A, isAlive: () => true, settleMs,
    limits: async (look) => void looks.push(look) });
  closedAfter(() => jobserver.close());
  return { jobserver, looks, stateDirectory };
}

test("an ask short of memory is not told to the limits, so the free cores go to what runs; one short of cores is", async () => {
  assert.deepEqual(await waitingToldOf({ jobs: 1, memoryBytes: 23 * 1024 ** 3 }), [1, 0]);
  assert.deepEqual(await waitingToldOf({ jobs: 3, memoryBytes: 1024 ** 3 }), [1, 1]);
});

test("HEY-477: nothing is handed to the limits for a host that cannot be read", async () => {
  const host = { some: 0, scopes: {}, clock: 0, broken: true };
  const { jobserver, looks } = withLimits(host);
  await jobserver.start();
  host.clock = 60_000;
  await jobserver.tick();
  assert.equal(looks.length, 0);
});

test("HEY-467: a stop told over the socket is handed on for the run's log", async () => {
  const stopped: string[] = [];
  const stateDirectory = socketStateDirectory();
  const jobserver = new Jobserver({ stateDir: stateDirectory, keys: keysOfQueue, log: () => {}, seams: seams({ some: 0, scopes: {}, clock: 0 }), unitOf: () => UNIT_A, isAlive: () => true, settleMs: 0,
    onStopped: (unit, body) => void stopped.push(`${unit} ${body.command}`) });
  await jobserver.start();
  closedAfter(() => jobserver.close());
  const client = await connectJobserver(jobserverSocket(stateDirectory));
  closedAfter(() => client.close());
  await client.acquire({ pid: 1, name: "sw", jobs: 1, scope: "s.scope" }, () => {});
  await client.stopped({ pid: 1, scope: "s.scope", peakBytes: 5, capBytes: 5 });
  assert.deepEqual(stopped, [`${UNIT_A} sw`]);
});

test("HEY-526: a round that waits for CPU in the queue reaches the desk, which calls a core back for it", async () => {
  const round = { phase: "queued", ticket: { key: "A11-1046", description: "", labels: [] }, review: [{ url: "https://github.com/me/atomaut/pull/1" }], fitWait: { wait: "waits for CPU", brief: "needs 1 core", on: "load" } };
  const queue = { entries: [ENTRY, round] } as unknown as Queue;
  const stateDirectory = socketStateDirectory();
  const jobserver = new Jobserver({ stateDir: stateDirectory, keys: () => ({ queue, clones: ["atomaut"], plans: false }), log: () => {}, seams: seams({ some: 0, scopes: {}, clock: 0 }), unitOf: () => UNIT_A, isAlive: () => true, settleMs: 0 });
  await jobserver.start();
  closedAfter(() => jobserver.close());
  const client = await connectJobserver(jobserverSocket(stateDirectory));
  closedAfter(() => client.close());
  const answer = await client.acquire({ pid: 1, name: "break-check", jobs: 8, minJobs: 1, elastic: true }, () => {});
  assert.ok(answer.ok);
  const { givingBack } = await client.budget(1);
  assert.deepEqual(givingBack?.map(({ caller, cores }) => [caller, cores]), [["A11-1046", 1]]);
});

const entryOf = (key: string) => ({ ...ENTRY, ticket: { ...ENTRY.ticket, key } });
const queuedAs = (mark: object) => [{ at: 1, kind: "queued", ...mark }];

test("HEY-523: the jobserver reads from the board's queue whose asks go last", async () => {
  const queue = { entries: [entryOf("HEY-1"), entryOf("HEY-2")], runLog: { "HEY-1": queuedAs({ by: "board", reason: "idle-fill" }), "HEY-2": queuedAs({}) } } as unknown as Queue;
  const stateDirectory = socketStateDirectory();
  const jobserver = new Jobserver({ stateDir: stateDirectory, keys: () => ({ queue, clones: [], plans: false }), log: () => {}, seams: seams({ some: 0, scopes: {}, clock: 0 }), unitOf: (pid) => [null, UNIT_A, UNIT_B][pid] ?? null, isAlive: () => true, settleMs: 0 });
  await jobserver.start();
  closedAfter(() => jobserver.close());
  const connected = async () => {
    const client = await connectJobserver(jobserverSocket(stateDirectory));
    closedAfter(() => client.close());
    return client;
  };
  const [holder, person, filled] = [await connected(), await connected(), await connected()];
  const wide = { jobs: 4, minJobs: 4, wait: true };
  const blocker = await holder.acquire({ pid: 3, name: "blocker", jobs: 4 }, () => {});
  assert.ok(blocker.ok);
  const asked: string[] = [];
  void person.acquire({ pid: 2, name: "person", ...wide }, (reason) => { asked.push(reason); }).catch(() => {});
  await until(() => asked.length > 0);
  const reasons: string[] = [];
  void filled.acquire({ pid: 1, name: "filled", jobs: 1, wait: true }, (reason) => { reasons.push(reason); }).catch(() => {});
  await until(() => reasons.length > 0);
  assert.match(reasons[0], /waits behind person/);
});

test("HEY-528: a round that cores are called back for waits beside the asks, so the limits leave nothing free", async () => {
  const round = { phase: "queued", ticket: { key: "A11-1046", description: "", labels: [] }, review: [{ url: "https://github.com/me/atomaut/pull/1" }], fitWait: { wait: "waits for CPU", brief: "needs 1 core", on: "load" } };
  const queue = { entries: [ENTRY, round] } as unknown as Queue;
  const stateDirectory = socketStateDirectory();
  const looks: LimitsLook[] = [];
  const jobserver = new Jobserver({ stateDir: stateDirectory, keys: () => ({ queue, clones: ["atomaut"], plans: false }), log: () => {}, seams: seams({ some: 0, scopes: {}, clock: 0 }), unitOf: () => UNIT_A, isAlive: () => true, settleMs: 0,
    limits: async (look) => void looks.push(look) });
  await jobserver.start();
  closedAfter(() => jobserver.close());
  const client = await connectJobserver(jobserverSocket(stateDirectory));
  closedAfter(() => client.close());
  await client.acquire({ pid: 1, name: "suite", jobs: 8, minJobs: 1, scope: "s.scope", wide: true }, () => {});
  await jobserver.tick();
  assert.equal(looks.at(-1)?.waiting, 1);
});

test("HEY-528: a look says what the leases could hold and how long the line has stood, and hands the limits the time", async () => {
  const host = { some: 0, scopes: {}, clock: 0, cores: 16 };
  const stateDirectory = socketStateDirectory();
  const looks: LimitsLook[] = [];
  const jobserver = new Jobserver({ stateDir: stateDirectory, keys: keysOfQueue, log: () => {}, seams: seams(host), unitOf: () => UNIT_A, isAlive: () => true, settleMs: 0, limits: async (look) => void looks.push(look) });
  await jobserver.start();
  closedAfter(() => jobserver.close());
  const client = await connectJobserver(jobserverSocket(stateDirectory));
  closedAfter(() => client.close());
  const other = await client.acquire({ pid: 1, name: "other", jobs: 12 }, () => {});
  const build = await client.acquire({ pid: 1, name: "build", jobs: 8, minJobs: 1 }, () => {});
  assert.ok(other.ok && build.ok);
  await client.release(other.lease.id);
  const tickAt = async (clock: number) => {
    host.clock = clock;
    await jobserver.tick();
    return jobserver.hostView().couldHold;
  };
  await tickAt(660_000);
  const seen = await tickAt(720_000);
  assert.ok(present(seen, "the look taken at twelve minutes").cores.fixed > 0, JSON.stringify(seen));
  assert.deepEqual(present(seen, "the look taken at twelve minutes").seconds, { wide: 0, fixed: 60 });
  assert.equal(looks.at(-1)?.now, 720_000);
});

test("HEY-528: a host that cannot be read says nothing of what its leases could hold", async () => {
  const { jobserver } = made({ some: 0, scopes: {}, clock: 0, broken: true });
  await jobserver.start();
  closedAfter(() => jobserver.close());
  await jobserver.tick();
  assert.equal(jobserver.hostView().couldHold, undefined);
});

test("HEY-560: the view says what the scope of a lease holds", async () => {
  const scope = `${UNIT_A}-cmd-3.scope`;
  const { jobserver, stateDirectory } = made({ some: 0, scopes: { [scope]: 1000 }, clock: 5 });
  await jobserver.start();
  closedAfter(() => jobserver.close());
  const client = await connectJobserver(jobserverSocket(stateDirectory));
  closedAfter(() => client.close());
  const answer = await client.acquire({ pid: 1, name: "suite", jobs: 1, memoryBytes: 2000, scope }, () => {});
  assert.ok(answer.ok);
  const { leases } = jobserver.view();
  assert.deepEqual(leases.map(({ memoryBytes, usedBytes }) => [memoryBytes, usedBytes]), [[2000, 1000]]);
});
