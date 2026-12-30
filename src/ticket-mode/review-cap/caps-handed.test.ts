/** HEY-610: the jobserver hands the reviews' caps each look, and the ledger as a lease is given or ends */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { SampleSeams } from "../host-pressure/sample.types.ts";
import { closedAfter, socketStateDirectory, UNIT_A } from "../jobserver/desk.test.support.ts";
import { Jobserver } from "../jobserver/service.ts";
import { jobserverSocket } from "../jobserver/socket.ts";
import { connectJobserver } from "../jobserver/socket/client.ts";
import type { CapLook, HandedHost } from "./review-cap.types.ts";

const SCOPE = `${UNIT_A}-1.scope`;
const PSI = "some avg10=0.00 avg60=0.00 avg300=0.00 total=0\n";
const MEMINFO = "MemTotal: 32000000 kB\nMemAvailable: 24000000 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB\n";

/** A `host` of one scope, at the time it says, whose pressure cannot be read when it is broken. */
const seams = (host: HandedHost): SampleSeams => ({
  sliceDir: async () => "/slice",
  list: async () => [SCOPE],
  read: async (path) => (path.endsWith("memory.current") ? "1\n" : "anon 1\n"),
  pressure: async () => {
    if (host.broken === true) throw new Error("ENOENT: no /proc/pressure");
    return PSI;
  },
  meminfo: async () => MEMINFO,
  load: () => 1,
  cores: () => 8,
  freeBytes: () => 1000,
  now: () => host.clock,
});

/** A started jobserver over `host` that settles after `settleMs`, its socket's folder, and the looks its reviews' caps were handed. */
async function handing(host: HandedHost, settleMs: number) {
  const looks: CapLook[] = [];
  const caps = async (look: CapLook): Promise<void> => void looks.push(look);
  const stateDirectory = socketStateDirectory();
  const jobserver = new Jobserver({ stateDir: stateDirectory, keys: () => ({ queue: { entries: [] } as never, clones: [], plans: false }), log: () => {}, seams: seams(host), unitOf: () => UNIT_A, isAlive: () => true, settleMs, caps });
  await jobserver.start();
  closedAfter(() => jobserver.close());
  return { jobserver, stateDirectory, looks };
}

test("HEY-610: the reviews' caps are handed each look, and may be lowered only once the jobserver has settled", async () => {
  const host = { clock: 0 };
  const { jobserver, looks } = await handing(host, 5000);
  await jobserver.tick();
  assert.deepEqual([looks.at(-1)?.isSettled, looks.at(-1)?.scopes.map((each) => each.scope)], [false, [SCOPE]]);
  host.clock = 5000;
  await jobserver.tick();
  assert.equal(looks.at(-1)?.isSettled, true);
});

test("HEY-610: the reviews' caps are handed the ledger as a lease is given and as it ends, with no look between", async () => {
  const { stateDirectory, looks } = await handing({ clock: 0 }, 0);
  const client = await connectJobserver(jobserverSocket(stateDirectory));
  closedAfter(() => client.close());
  const before = looks.length;
  const answer = await client.acquire({ pid: 1, name: "lint", memoryBytes: 1024 ** 3 }, () => {});
  assert.ok(answer.ok);
  assert.deepEqual(looks.slice(before).map((look) => look.leases.map((lease) => lease.name)), [["lint"]]);
  await client.release(answer.lease.id);
  assert.deepEqual(looks.at(-1)?.leases, []);
});

test("HEY-610: a host that cannot be read hands the reviews' caps nothing", async () => {
  const { jobserver, looks } = await handing({ clock: 0, broken: true }, 0);
  await jobserver.tick();
  assert.deepEqual(looks, []);
});

test("HEY-610: the reviews' caps are handed the ledger as a lease grows, with no look between", async () => {
  const { stateDirectory, looks } = await handing({ clock: 0 }, 0);
  const client = await connectJobserver(jobserverSocket(stateDirectory));
  closedAfter(() => client.close());
  const answer = await client.acquire({ pid: 1, name: "tests", jobs: 1, memoryBytes: 1024 ** 3, elastic: true }, () => {});
  assert.ok(answer.ok);
  const before = looks.length;
  const shared = await client.share({ pid: 1, name: "tests", at: 0, startedJobs: 1, perJobBytes: 1024 ** 3, running: 3, jobs: 4 });
  assert.ok(shared.ok);
  assert.ok(looks.length > before);
  assert.equal(looks.at(-1)?.leases[0]?.memoryBytes, shared.memoryBytes);
});
