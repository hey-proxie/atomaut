// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the files are text in a throwaway folder or made in memory; nothing is spawned
/** HEY-143: services outside the runs are read, and a heavy one holds a CPU token and the memory it has lately used */
import assert from "node:assert/strict";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { MEMINFO_ENV } from "../../host/spawn-memory-floor.ts";
import { RUNS_CGROUP_ENV } from "../host-memory/reading.ts";
import { budgetFor } from "../jobserver/budget.ts";
import { admit } from "./admission.ts";
import { liveSampleSeams, takeSample } from "./sample.ts";
import { FLOOR, GB, hostSample } from "./samples.test.support.ts";
import { SERVICE_WINDOW_MS, serviceMemory, serviceTokens, serviceWatch } from "./services.ts";

const MEMINFO = "MemTotal: 32000000 kB\nMemAvailable: 24000000 kB\nSwapTotal: 8000000 kB\nSwapFree: 7000000 kB\n";
const PSI = "some avg10=0.00 avg60=0.00 avg300=0.00 total=0\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=0\n";

const MANAGER = "user.slice/user-1000.slice/user@1000.service";
const RUNS = `${MANAGER}/agent.slice/agent-org.slice/agent-org-runs.slice`;

/** A user manager's cgroup tree holding the files of `units`, each a path under it with what it uses, and the runs' slice. */
function manager(units: Readonly<Record<string, number>>) {
  const root = temporaryDirectory("host-services-");
  mkdirSync(join(root, RUNS), { recursive: true });
  writeFileSync(join(root, "meminfo"), MEMINFO);
  const usage = Object.entries(units).map(([path, bytes]) => ({ file: join(root, MANAGER, path, "memory.current"), bytes }));
  for (const { file } of usage) mkdirSync(dirname(file), { recursive: true });
  for (const { file, bytes } of usage) writeFileSync(file, `${bytes}\n`);
  for (const { file } of usage) writeFileSync(join(dirname(file), "memory.stat"), "anon 1\n");
  return { ...liveSampleSeams({ [MEMINFO_ENV]: join(root, "meminfo"), [RUNS_CGROUP_ENV]: join(root, RUNS) }), pressure: async () => PSI };
}

/** A sample at `at` with one service of `bytes`. */
const using = (at: number, bytes: number) => hostSample({ at, services: [{ service: "bookctx-mcp.service", bytes, recentBytes: bytes }] });

test("HEY-143: the sample has every service of the user manager outside the runs' slice, and no run's scope or command", async () => {
  const sample = await takeSample(manager({
    "app.slice/bookctx-mcp.service": 700,
    "app.slice/atomaut-herdr.service": 900,
    "session.slice/dbus.service": 5,
    "app.slice/app-ovis.slice/ovis.service": 40,
    "agent.slice/agent-org.slice/agent-org-runs.slice/agent-org-run-HEY_1-1.scope": 1000,
    "agent.slice/agent-org.slice/agent-org-runs.slice/inner.service": 1,
    "init.scope": 3,
  }));
  assert.ok(!("unavailable" in sample));
  assert.deepEqual(sample.services.map(({ service, bytes }) => [service, bytes]).toSorted((a, b) => compareCodeUnits(String(a), String(b))), [["atomaut-herdr.service", 900], ["bookctx-mcp.service", 700], ["dbus.service", 5], ["ovis.service", 40]]);
  assert.deepEqual(sample.scopes.map(({ unit }) => unit), ["agent-org-run-HEY_1"]);
});

test("HEY-143: a service that spiked holds a token and what it gave back for ten minutes, and then only what it uses", () => {
  const watch = serviceWatch();
  watch(using(0, 10 * GB));
  const after = watch(using(5_000, 0.5 * GB));
  assert.deepEqual([serviceMemory(after.services), serviceTokens(after.services)], [9.5 * GB, 1]);
  const later = watch(using(SERVICE_WINDOW_MS, 0.5 * GB));
  assert.deepEqual([serviceMemory(later.services), serviceTokens(later.services)], [0, 0]);
});

test("HEY-143: a service that never used a gigabyte holds nothing", () => {
  const watch = serviceWatch();
  watch(using(0, 0.9 * GB));
  const after = watch(using(5_000, 0.1 * GB));
  assert.deepEqual([serviceMemory(after.services), serviceTokens(after.services)], [0, 0]);
});

test("HEY-143: what a heavy service holds is free neither to a start nor to a worker's budget", () => {
  const sample = hostSample({ availableBytes: 14 * GB + FLOOR, services: [{ service: "bookctx-mcp.service", bytes: GB, recentBytes: 11 * GB }] });
  const state = { state: "calm", why: "nothing stalls", quiet: 0 } as const;
  assert.deepEqual(admit({ role: "worker", keys: [] }, { sample: { ...sample, availableBytes: 13 * GB + FLOOR }, state, ledger: [], peaks: {} }, { runs: 1, claims: [] }), {
    wait: "waits for memory: needs about 4.0 GB (assumed: no worker run of its kind has been measured), 1.0 GB free (10.0 GB kept for services outside runs); 2 cores and 2.0 GB kept for short work", brief: "needs 4.0 GB", on: "memory",
  });
  const budget = budgetFor({ unit: null, pid: 1 }, { sample, state, ledger: [], runCores: 0 });
  assert.deepEqual([budget.memoryBytes, budget.jobs], [2 * GB, 13]);
});

test("HEY-143: a service's page cache and reclaimable slab are free memory, not what it holds, so reading files makes no service heavy", async () => {
  const seams = manager({ "app.slice/atomaut-herdr.service": 8000 });
  const stat = "anon 200\nshmem 700\nactive_file 400\ninactive_file 6000\nslab_reclaimable 500\ninactive_anon 1000\n";
  const read = async (path: string): Promise<string> => (path.endsWith("memory.stat") ? stat : seams.read(path));
  const sample = await takeSample({ ...seams, read });
  assert.ok(!("unavailable" in sample));
  assert.deepEqual(sample.services.map(({ bytes }) => bytes), [1100]);
});
