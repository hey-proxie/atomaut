/** HEY-451: the runnable processes of a scope, and whether its run is held to a share */
import assert from "node:assert/strict";
import { test } from "node:test";

import { takeSample } from "../sample.ts";
import type { SampleSeams } from "../sample.types.ts";
import { GB, scopeSample } from "../samples.test.support.ts";
import { cpuCount, isHeldToShare, mostRunnable, quotaCores, readRunnable } from "./runnable.ts";

const status = (state: string, cpus: string): string => `State:\t${state} (x)\nCpus_allowed_list:\t${cpus}\n`;

/** Seams over a scope whose processes are those of `statuses` by pid; a pid with null has ended. */
const over = (statuses: Record<string, string | null>) => ({
  procRoot: "/proc",
  children: async () => [],
  read: async (path: string) => {
    if (path.endsWith("cgroup.procs")) return `${Object.keys(statuses).join("\n")}\n`;
    const found = statuses[path.split("/", 3)[2]];
    if (found === null || found === undefined) throw new Error("ENOENT");
    return found;
  },
});

test("HEY-451: only running processes count, and those allowed fewer CPUs than the host has are pinned", async () => {
  const seams = over({ 1: status("R", "0-1"), 2: status("R", "0-15"), 3: status("S", "0"), 4: null });
  assert.deepEqual(await readRunnable(seams, "/scope", 16), { runnable: 2, pinned: 1 });
});

test("HEY-451: exactly half pinned is not held, more than half is, and a quota under the cores is", () => {
  const counted = { runnable: 4, pinned: 2 };
  assert.equal(isHeldToShare({ quota: null, counted, cores: 16 }), false);
  assert.equal(isHeldToShare({ quota: null, counted: { runnable: 4, pinned: 3 }, cores: 16 }), true);
  assert.equal(isHeldToShare({ quota: 2, counted: null, cores: 16 }), true);
  assert.equal(isHeldToShare({ quota: 16, counted: null, cores: 16 }), false);
});

test("HEY-451: cpu.max gives cores or no quota, and a CPU list its number", () => {
  assert.deepEqual([quotaCores("200000 100000\n"), quotaCores("max 100000\n"), quotaCores("")], [2, null, null]);
  assert.equal(cpuCount("0-3,8,10-11"), 7);
});

/** A scope of `unit` called `name` with `runnable` processes. */
const scope = (unit: string, runnable: number | undefined, name: string) => scopeSample({ unit, scope: name, bytes: GB, runnable });

test("HEY-451: the run with the most runnable processes counts all its scopes, and none has any on a quiet host", () => {
  assert.deepEqual(mostRunnable([scope("a", 3, "a1"), scope("b", 2, "b1"), scope("b", 2, "b2")]), { unit: "b", runnable: 4 });
  assert.equal(mostRunnable([scope("a", 0, "a1"), scope("b", undefined, "b1")]), null);
});

/** The paths a sample of one scope reads on a host with `load` and a `cpu some` of `some`. */
async function readsOf(load: number, some: number): Promise<string[]> {
  const read: string[] = [];
  const seams: SampleSeams = {
    meminfo: async () => "MemTotal: 32000000 kB\nMemAvailable: 24000000 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB\n",
    sliceDir: async () => "/slice",
    list: async () => ["agent-org-run-HEY_1-1.scope"],
    read: async (path) => {
      read.push(path);
      return path.endsWith("memory.current") || path.endsWith("memory.stat") ? "1\n" : "";
    },
    children: async () => [],
    pressure: async (resource) => `some avg10=${resource === "cpu" ? some : 0} avg60=0 avg300=0 total=0\n`,
    load: () => load, cores: () => 16, freeBytes: () => 0, now: () => 0,
  };
  await takeSample(seams);
  return read.filter((path) => path.endsWith("cgroup.procs"));
}

test("HEY-451: processes are read only when the load is past the cores or cpu some is at the busy mark", async () => {
  assert.deepEqual(await readsOf(16, 39.9), []);
  const [loaded, stalled] = [await readsOf(16.1, 0), await readsOf(1, 40)];
  assert.deepEqual([loaded.length, stalled.length], [1, 1]);
});

test("HEY-451: a service gives its cpu some, and one with a quota under the host's cores is held", async () => {
  const manager = "/cgroup/user@1000.service";
  const files: Record<string, string> = { "memory.current": "1\n", "memory.stat": "anon 1\n", "cpu.max": "100000 100000\n", "cpu.pressure": "some avg10=90 avg60=0 avg300=0 total=0\n" };
  const sample = await takeSample({
    meminfo: async () => "MemTotal: 32000000 kB\nMemAvailable: 24000000 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB\n",
    sliceDir: async () => `${manager}/agent-org-runs.slice`,
    list: async (path) => (path === manager ? ["a.service"] : []),
    read: async (path) => files[path.slice(path.lastIndexOf("/") + 1)] ?? "",
    pressure: async () => "some avg10=0 avg60=0 avg300=0 total=0\n",
    load: () => 1, cores: () => 16, freeBytes: () => 0, now: () => 0,
  });
  assert.ok(!("unavailable" in sample));
  assert.deepEqual(sample.services, [{ service: "a.service", bytes: 1, recentBytes: 1, cpuSome: 90, isHeld: true }]);
});
