// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the floor is pure
/** HEY-249: the host keeps a floor of memory free, more of it when swap is nearly full, and nothing is admitted under it */
import assert from "node:assert/strict";
import { test } from "node:test";
import { GB, hostSample } from "../host-pressure/samples.test.support.ts";
import { floorOf, ordinaryFloor, shortReason } from "./floor.ts";

const FULL_SWAP = { swapTotalBytes: 8 * GB, swapFreeBytes: 0.4 * GB };

test("HEY-249: a large host keeps 4 GB, and a small one a sixth of its memory", () => {
  assert.equal(ordinaryFloor(hostSample()), 4 * GB);
  assert.equal(ordinaryFloor(hostSample({ totalBytes: 12 * GB })), 2 * GB);
});

test("HEY-249: under a quarter of swap free the floor is 6 GB, and a host with no swap keeps the ordinary one", () => {
  assert.equal(floorOf(hostSample(FULL_SWAP)), 6 * GB);
  assert.equal(floorOf(hostSample({ swapTotalBytes: 8 * GB, swapFreeBytes: 2 * GB })), 4 * GB);
  assert.equal(floorOf(hostSample({ swapTotalBytes: 0, swapFreeBytes: 0 })), 4 * GB);
});

test("HEY-249: swap only raises the floor: full swap with 5 GB available holds, and with 15 GB available admits", () => {
  assert.equal(shortReason(hostSample({ ...FULL_SWAP, availableBytes: 5 * GB })), "waits for memory: the host has 5.0 GB available and keeps 6.0 GB free, swap 7.6 of 8.0 GB used");
  assert.equal(shortReason(hostSample({ ...FULL_SWAP, availableBytes: 15 * GB })), null);
  assert.equal(shortReason(hostSample({ availableBytes: 2.1 * GB })), "waits for memory: the host has 2.1 GB available and keeps 4.0 GB free");
  assert.equal(shortReason(hostSample({ availableBytes: 4 * GB })), null);
});
