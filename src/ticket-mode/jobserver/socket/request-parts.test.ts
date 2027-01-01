// @ts-check
/** What the parts of a request must be */
import assert from "node:assert/strict";
import { test } from "node:test";

import { closedAfter, until } from "../desk.test.support.ts";
import { connectJobserver } from "./client.ts";
import { HOLD_PARTS, partsOf } from "./request-parts.ts";
import { raw, served } from "./served-desk.test.support.ts";

test("HEY-143: a request that is none is refused, saying why", async () => {
  const { path } = await served();
  for (const line of ["not json", "[1]", "{\"op\":\"stop\"}"]) assert.match(await raw(path, `${line}\n`), /a request is one JSON object a line/);
  const acquire = (over: Record<string, unknown>) => raw(path, `${JSON.stringify({ op: "acquire", pid: 1, name: "n", ...over })}\n`);
  assert.match(await acquire({ pid: -1 }), /pid must be a process id/);
  assert.match(await acquire({ name: "" }), /name must be a short non-empty text/);
  for (const wrong of [{ jobs: 0 }, { memoryBytes: "1" }, { scope: 3 }, { wait: "yes" }, { detached: 1 }]) assert.match(await acquire(wrong), new RegExp(`${Object.keys(wrong)[0]} is not of its kind`));
});

test("HEY-339: a hold with a field not of its kind is refused, and one that is takes a lease that ends with its connection", async () => {
  const { desk, path } = await served();
  const client = await connectJobserver(path);
  const hold = { pid: 1, name: "replay", jobs: 2, memoryBytes: 10, at: 0 };
  assert.deepEqual(await client.hold({ ...hold, jobs: 0 }), { ok: false, reason: "jobs is not of its kind" });
  assert.deepEqual(await client.hold({ ...hold, elastic: { startedJobs: 1, perJobBytes: 0 } }), { ok: false, reason: "elastic is not of its kind" });
  assert.equal(desk.leases().length, 0);
  const holding = await client.hold(hold);
  assert.equal(holding.ok, true);
  assert.equal(desk.leases().length, 1);
  client.close();
  await until(() => desk.leases().length === 0);
});

test("HEY-467: a stop with a field not of its kind is refused, saying which, as is a command that is no short text", async () => {
  const { path } = await served();
  const stop = { op: "stopped", pid: 1, scope: "s", peakBytes: 1, capBytes: 1 };
  for (const [field, value] of [["pid", 0], ["scope", ""], ["peakBytes", -1], ["capBytes", "x"]] as const) {
    assert.equal(await raw(path, `${JSON.stringify({ ...stop, [field]: value })}\n`), JSON.stringify({ ok: false, reason: `${field} is not of its kind` }));
  }
  const long = "c".repeat(201);
  assert.equal(await raw(path, `${JSON.stringify({ op: "acquire", pid: 1, name: "n", command: long })}\n`), JSON.stringify({ ok: false, reason: "command is not of its kind" }));
});

test("HEY-526: the least of an elastic lease goes with a hold and with a share, and one that is no count is refused", async () => {
  const { desk, path } = await served();
  const client = await connectJobserver(path);
  closedAfter(() => client.close());
  const hold = { pid: 1, name: "check", jobs: 2, memoryBytes: 10, at: 0 };
  const elastic = { startedJobs: 2, perJobBytes: 5, least: 0 };
  assert.deepEqual(await client.hold({ ...hold, elastic }), { ok: false, reason: "elastic is not of its kind" });
  const held = await client.hold({ ...hold, elastic: { ...elastic, least: 2 } });
  assert.equal(held.ok, true);
  const share = { pid: 2, name: "other", at: 0, startedJobs: 2, perJobBytes: 5, running: 1 };
  assert.deepEqual(await client.share({ ...share, least: 0 }), { ok: false, reason: "least is not of its kind" });
  await client.share({ ...share, least: 1 });
  assert.deepEqual(desk.leases().map((lease) => lease.elastic?.least), [2, 1]);
});

test("HEY-528: wide goes with an acquire and workers with a hold, so a restarted board has them", async () => {
  const { desk, path } = await served();
  const client = await connectJobserver(path);
  closedAfter(() => client.close());
  const given = await client.acquire({ pid: 1, name: "suite", jobs: 4, scope: "s.scope", wide: true }, () => {});
  assert.ok(given.ok);
  assert.equal(given.lease.elastic?.workers, 4);
  const elastic = { startedJobs: 1, perJobBytes: 5, workers: 0 };
  const hold = { pid: 2, name: "other", jobs: 1, memoryBytes: 10, at: 0 };
  assert.deepEqual(await client.hold({ ...hold, elastic }), { ok: false, reason: "elastic is not of its kind" });
  await client.hold({ ...hold, elastic: { ...elastic, workers: 6 } });
  assert.equal(desk.leases()[1].elastic?.workers, 6);
});

test("HEY-655: a share put back may say its command runs a break check", () => {
  const message = { pid: 1, name: "verify", jobs: 5, memoryBytes: 1, at: 0, runsBreakCheck: true };
  assert.deepEqual(partsOf(message, HOLD_PARTS), message);
  assert.equal(partsOf({ ...message, runsBreakCheck: "yes" }, HOLD_PARTS), "runsBreakCheck is not of its kind");
});
