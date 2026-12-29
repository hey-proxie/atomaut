/** HEY-584: a lease whose command works in another scope is seen, booked and learnt at what its process tree holds */
import assert from "node:assert/strict";
import { test } from "node:test";

import { conciseBudget } from "../../mcp/host-tools/budget-tool.ts";
import { budgetSamples } from "../board-figures/budget-figures.ts";
import { madeHost } from "../host-pressure/lease-trees.test.support.ts";
import type { MadeHost } from "../host-pressure/lease-trees.test.types.ts";
import { loadPeaks, savePeaks } from "../host-pressure/peaks.ts";
import { liveSampleSeams } from "../host-pressure/sample.ts";
import type { SampleSeams } from "../host-pressure/sample.types.ts";
import { GB } from "../host-pressure/samples.test.support.ts";
import { connectJobserver } from "./client.ts";
import { closedAfter, socketStateDirectory, UNIT_A } from "./desk.test.support.ts";
import type { Ask } from "./index.types.ts";
import type { LeaseOf, RigOf, Said } from "./lease-tree.test.types.ts";
import { Jobserver } from "./service.ts";
import { jobserverSocket } from "./socket.ts";

const SCOPE = `${UNIT_A}-cmd-2.scope`;
const PASS = "/app.slice/run-u1.scope";
const PSI = "some avg10=0.00 avg60=0.00 avg300=0.00 total=0\n";
const COMMAND = "o/r:.:reading";

async function assertOneGigabyteSaidAndLearnt({ unit, scope }: LeaseOf): Promise<void> {
  const { jobserver, client, scopes, stateDirectory, acquire, startPass, endPass } = await rig({ unit });
  const lease = await acquire(scope === undefined ? {} : { scope });
  if (scope !== undefined) scopes[scope] = 0;
  startPass(GB);
  await jobserver.tick();
  const said = saidOf(jobserver);
  assert.equal(said.metric, GB);
  assert.match(said.tool, /uses 1\.0 GB/);
  endPass();
  await client.release(lease.id);
  await jobserver.tick();
  assertLearnt(stateDirectory);
}

/** What the metric and the `budget` tool of `jobserver` say the lease uses. */
function saidOf(jobserver: Jobserver): Said {
  const samples = budgetSamples((name, value, labels = {}) => ({ labels: { __name__: name, host: "h", ...labels }, value }), { host: jobserver.hostView(), waits: [], earlier: new Map(), teams: new Set() });
  return { metric: samples.find((each) => each.labels.__name__ === "atomaut_memory_lease_used_bytes")?.value, tool: conciseBudget(jobserver.view()) };
}

/** A jobserver over a made-up host, for a lease of the run `unit` that keeps its state in `stateDirectory`: the runs' slice holds `scopes`, and `made` is its `/proc` and the cgroups outside. The holder is process 10. */
async function rig({ unit, stateDirectory = socketStateDirectory() }: RigOf) {
  const made = madeHost();
  const scopes: Record<string, number> = {};
  const logged: string[] = [];
  made.process(1, { ppid: 0, cgroup: "/init.scope", anon: 0 });
  made.process(10, { ppid: 1, cgroup: "/shell.scope", anon: 0 });
  const seams = seamsOf(scopes, made);
  const jobserver = new Jobserver({ stateDir: stateDirectory, keys: () => ({ queue: { entries: [] } as never, clones: [], plans: false }), log: (line) => { logged.push(line); }, seams, unitOf: () => unit, isAlive: () => true, settleMs: 0 });
  await jobserver.start();
  closedAfter(() => jobserver.close());
  const client = await connectJobserver(jobserverSocket(stateDirectory));
  closedAfter(() => client.close());
  const acquire = async (over: Partial<Ask> = {}) => {
    const answer = await client.acquire({ pid: 10, name: "foresay-reading", command: COMMAND, jobs: 12, capsApart: true, ...over }, () => {});
    assert.ok(answer.ok);
    return answer.lease;
  };
  return { jobserver, client, made, scopes, logged, stateDirectory, acquire, ...passOf(made, scopes, unit) };
}

/** The reads of a calm host of 16 cores whose slice holds `scopes`, and whose `/proc` is that of `made`. */
function seamsOf(scopes: Record<string, number>, made: MadeHost): SampleSeams {
  return {
    sliceDir: async () => "/slice",
    list: async () => Object.keys(scopes),
    read: async (path) => sliceFile(scopes, path),
    meminfo: async () => "MemTotal: 32000000 kB\nMemAvailable: 24000000 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB\n",
    pressure: async () => PSI,
    load: () => 1,
    cores: () => 16,
    freeBytes: () => 1000,
    now: () => 0,
    procs: made.procs,
  };
}

/** The text of the file `path` of the slice that holds `scopes`. */
function sliceFile(scopes: Record<string, number>, path: string): string {
  if (path.endsWith("memory.current")) return `${scopes[path.split("/", 3)[2]]}\n`;
  return path.endsWith("memory.stat") ? "anon 1\n" : "";
}

/** Starts and ends the command's work in a scope of its own, on the host `made` with the slice's `scopes`, for the run `unit`. */
function passOf(made: MadeHost, scopes: Record<string, number>, unit: string | null) {
  const startPass = (bytes: number): void => {
    made.process(11, { ppid: 10, cgroup: unit === null ? "/shell.scope" : `/runs.slice/${SCOPE}`, anon: 0 });
    made.process(12, { ppid: 11, cgroup: PASS, anon: 0 });
    made.cgroup(PASS, { current: bytes });
  };
  const endPass = (): void => {
    made.end(11);
    made.end(12);
    made.remove(PASS);
    Reflect.deleteProperty(scopes, SCOPE);
  };
  return { startPass, endPass };
}

/** The peaks on file at `stateDirectory` are the 1 GB, under the name and under what the command is. */
function assertLearnt(stateDirectory: string): void {
  const peaks = loadPeaks(stateDirectory);
  const learnt = [peaks["cmd:foresay-reading"], peaks[`command:${COMMAND}`]].map((of) => of?.map(({ memoryBytes, jobs, whole, busiest }) => ({ memoryBytes, jobs, whole, busiest })));
  assert.deepEqual(learnt, Array.from({ length: 2 }, () => [{ memoryBytes: GB, jobs: 12, whole: true, busiest: undefined }]));
}

test("HEY-584: a lease with a scope of its own shows 1 GB in another scope in the metric, the tool and the learnt peak", () => assertOneGigabyteSaidAndLearnt({ unit: UNIT_A, scope: SCOPE }));

test("HEY-584: a lease of a person's shell shows 1 GB in another scope in the metric, the tool and the learnt peak", () => assertOneGigabyteSaidAndLearnt({ unit: null, scope: undefined }));

/** One run of the command on a rig of `jobserver`, `client`, `made`, `scopes`, `acquire`, `startPass` and `endPass`, in which the second look is refused, so its use is not seen. */
async function unreadRun({ jobserver, client, made, scopes, acquire, startPass, endPass }: Awaited<ReturnType<typeof rig>>): Promise<void> {
  const lease = await acquire({ scope: SCOPE, memoryBytes: 10 * GB });
  Object.assign(scopes, { [SCOPE]: GB / 8 });
  startPass(8 * GB);
  await jobserver.tick();
  assert.equal(jobserver.view().leases[0].usedBytes, 8 * GB + GB / 8);
  made.fail(`/sys/fs/cgroup${PASS}/memory.current`, "EACCES");
  await jobserver.tick();
  const [seen] = jobserver.view().leases;
  assert.equal(seen.usedBytes, undefined);
  made.mend(`/sys/fs/cgroup${PASS}/memory.current`);
  endPass();
  await client.release(lease.id);
  await jobserver.tick();
}

test("HEY-584: a lease whose own scope is never seen is learnt at what its tree holds", async () => {
  const { jobserver, client, stateDirectory, acquire, startPass, endPass } = await rig({ unit: UNIT_A });
  const lease = await acquire({ scope: SCOPE });
  startPass(GB);
  await jobserver.tick();
  endPass();
  await client.release(lease.id);
  await jobserver.tick();
  assertLearnt(stateDirectory);
});

test("HEY-584: the reads of the live host take in /proc, for each lease's process tree", () => {
  assert.equal(liveSampleSeams({}).procs?.procRoot, "/proc");
});

test("HEY-584: a command one look could not read records no peak, and is then booked at what it named", async () => {
  const made = await rig({ unit: UNIT_A });
  await unreadRun(made);
  await unreadRun(made);
  await unreadRun(made);
  assert.deepEqual(loadPeaks(made.stateDirectory), {});
  const next = await made.acquire({ scope: SCOPE, memoryBytes: 10 * GB });
  assert.equal(next.memoryBytes, 10 * GB);
});

test("HEY-584: a run's lease with no scope is learnt at its whole tree, its processes in the run's scope included", async () => {
  const { jobserver, client, made, scopes, stateDirectory, acquire, startPass, endPass } = await rig({ unit: UNIT_A });
  const lease = await acquire();
  startPass(GB);
  made.process(11, { ppid: 10, cgroup: `/runs.slice/${SCOPE}`, anon: GB / 4 });
  scopes[SCOPE] = GB / 4;
  await jobserver.tick();
  assert.equal(saidOf(jobserver).metric, GB);
  endPass();
  await client.release(lease.id);
  await jobserver.tick();
  assert.equal(loadPeaks(stateDirectory)["cmd:foresay-reading"]?.[0]?.memoryBytes, GB + GB / 4);
});

test("HEY-584: an ask that names 10.7 GB drops three old 0.1 GB peaks before it is sized, once", async () => {
  const stateDirectory = socketStateDirectory();
  const small = [1, 2, 3].map((at) => ({ memoryBytes: GB / 10, cores: 0, at, jobs: 12 }));
  await savePeaks(stateDirectory, { "cmd:foresay-reading": small, [`command:${COMMAND}`]: small });
  const { client, logged, acquire } = await rig({ unit: null, stateDirectory });
  const first = await acquire({ memoryBytes: 10.7 * GB });
  assert.equal(first.memoryBytes, Math.round(10.7 * GB));
  assert.deepEqual(loadPeaks(stateDirectory), {});
  await client.release(first.id);
  await acquire({ memoryBytes: 10.7 * GB });
  assert.deepEqual(logged.map((line) => line.split(":").slice(0, 2).join(":")), ["jobserver: dropped the old peaks of cmd", "jobserver: dropped the old peaks of command"]);
});
