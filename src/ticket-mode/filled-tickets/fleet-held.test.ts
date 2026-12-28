/**
 * HEY-523: the fleet's leases are read beside the pass, at most once a minute, and an old answer is none
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";

import { testEach } from "../../lib/test-each.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { ListingRead } from "../wait-on/wait-read.types.ts";
import { FLEET_READ_EVERY_MS, fleetHeld, newFleetRead } from "./fleet-held.ts";

/** A pool whose fleet client answers as `client` does, at a time `clock.now`. */
function poolOf(client: ListingRead) {
  const clock = { now: 1_000_000, asked: 0 };
  const fleetLeases = () => {
    clock.asked += 1;
    return client();
  };
  const context = { fit: { fleet: newFleetRead() }, now: () => clock.now, fleetReads: { fleetLeases } } as unknown as PoolContext;
  return { context, clock };
}

const LIST = JSON.stringify({ leases: [{ holder: "fleet-jobs:fj-1", kind: "capture", label: "P-1", boxes: 2 }] });

test("HEY-523: the first ask reads beside the pass, and the answer is there at the next", async () => {
  const { context, clock } = poolOf(async () => LIST);
  assert.deepEqual(fleetHeld(context), { unread: "the fleet's leases are not read yet" });
  await settle();
  assert.deepEqual(fleetHeld(context), { leases: [{ holder: "fleet-jobs:fj-1", kind: "capture", label: "P-1", boxes: 2 }] });
  assert.equal(clock.asked, 1);
});

test("HEY-523: it asks again only after a minute, and an answer two minutes old is none", async () => {
  const { context, clock } = poolOf(async () => LIST);
  fleetHeld(context);
  await settle();
  assert.equal(FLEET_READ_EVERY_MS, 60_000);
  clock.now += FLEET_READ_EVERY_MS - 1;
  fleetHeld(context);
  assert.equal(clock.asked, 1);
  clock.now += 1;
  assert.ok("leases" in fleetHeld(context));
  assert.equal(clock.asked, 2);
  await settle();
  clock.now += 2 * FLEET_READ_EVERY_MS;
  assert.deepEqual(fleetHeld(context), { unread: "the fleet's leases are not read yet" });
});

test("HEY-523: a read that is still out is not asked for again", () => {
  const { context, clock } = poolOf(() => new Promise<string>(() => {}));
  fleetHeld(context);
  clock.now += 5 * FLEET_READ_EVERY_MS;
  fleetHeld(context);
  assert.equal(clock.asked, 1);
});

const UNREAD = { unread: "the fleet's leases could not be read, and are read again in a minute" };

testEach("HEY-523: a failed read holds, and a host with no client has no leases", [
  { name: "a client that fails", client: async (): Promise<string> => { throw new Error("fleet lease list failed: no route"); }, held: UNREAD },
  { name: "a list that is not one", client: async () => "nonsense", held: UNREAD },
  { name: "no client", client: async (): Promise<string> => { throw new Error("spawn fleet ENOENT", { cause: Object.assign(new Error("spawn"), { code: "ENOENT" }) }); }, held: { leases: [] } },
], async ({ client, held }) => {
  const { context } = poolOf(client);
  fleetHeld(context);
  await settle();
  assert.deepEqual(fleetHeld(context), held);
});
