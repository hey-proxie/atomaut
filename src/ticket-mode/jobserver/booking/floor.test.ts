/** HEY-249: the host keeps a floor of memory free, more of it when swap is nearly full and memory stalls (HEY-615), and nothing is admitted under it */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { GB, hostSample, stall } from "../../host-pressure/samples.test.support.ts";
import { asked, madeUpDesk } from "../desk.test.support.ts";
import { floorOf, ordinaryFloor, shortReason } from "./floor.ts";

const FULL_SWAP = { swapTotalBytes: 8 * GB, swapFreeBytes: 0.4 * GB };
const STALLING = { psi: { memory: stall(2), cpu: stall(), io: stall() } };

test("HEY-249: a large host keeps 4 GB, and a small one a sixth of its memory", () => {
  assert.equal(ordinaryFloor(hostSample()), 4 * GB);
  assert.equal(ordinaryFloor(hostSample({ totalBytes: 12 * GB })), 2 * GB);
});

test("HEY-249: under a quarter of swap free while memory stalls the floor is 6 GB, and a host with no swap keeps the ordinary one", () => {
  assert.equal(floorOf(hostSample({ ...FULL_SWAP, ...STALLING })), 6 * GB);
  assert.equal(floorOf(hostSample({ swapTotalBytes: 8 * GB, swapFreeBytes: 2 * GB, ...STALLING })), 4 * GB);
  assert.equal(floorOf(hostSample({ swapTotalBytes: 0, swapFreeBytes: 0, ...STALLING })), 4 * GB);
});

test("HEY-249: swap only raises the floor: full swap with 5 GB available holds, and with 15 GB available admits", () => {
  assert.equal(shortReason(hostSample({ ...FULL_SWAP, ...STALLING, availableBytes: 5 * GB })), "waits for memory: the host has 5.0 GB available and keeps 6.0 GB free, swap 7.6 of 8.0 GB used");
  assert.equal(shortReason(hostSample({ ...FULL_SWAP, ...STALLING, availableBytes: 15 * GB })), null);
  assert.equal(shortReason(hostSample({ availableBytes: 2.1 * GB })), "waits for memory: the host has 2.1 GB available and keeps 4.0 GB free");
  assert.equal(shortReason(hostSample({ availableBytes: 4 * GB })), null);
});

test("HEY-615: full swap with no memory stall keeps the ordinary 4 GB, and a stall under 2% does too", () => {
  assert.equal(floorOf(hostSample(FULL_SWAP)), 4 * GB);
  const barely = hostSample({ ...FULL_SWAP, psi: { ...STALLING.psi, memory: stall(1.9) } });
  assert.equal(floorOf(barely), 4 * GB);
  assert.equal(shortReason(hostSample({ ...FULL_SWAP, availableBytes: 3 * GB })), "waits for memory: the host has 3.0 GB available and keeps 4.0 GB free");
});

test("HEY-615: a 5 GB ask is leased on a 30 GB host with full swap, no stall and 12 GB available", () => {
  const { desk, world } = madeUpDesk();
  world.sample = hostSample({ ...FULL_SWAP, totalBytes: 30 * GB, availableBytes: 12 * GB });
  const answer = present(asked(desk, { pid: 1, name: "five", jobs: 1, memoryBytes: 5 * GB }).answers[0], "the desk's answer");
  assert.ok(answer.ok, JSON.stringify(answer));
  assert.equal(answer.lease.memoryBytes, 5 * GB);
});
