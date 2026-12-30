// @ts-check
/** What `GET /api/budget` answers of each lease */
import assert from "node:assert/strict";
import { test } from "node:test";

import { closedAfter,UNIT_A } from "../desk.test.support.ts";
import { jobserverSocket } from "../socket.ts";
import { connectJobserver } from "../socket/client.ts";
import { made } from "./made-host.test.support.ts";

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
