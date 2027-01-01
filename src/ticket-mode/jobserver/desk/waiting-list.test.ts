/** HEY-655: an ask that waits for cores is told which lease holds the most */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { GB } from "../../host-pressure/samples.test.support.ts";
import { asked, madeUpDesk } from "../desk.test.support.ts";

const SERVICE = "atomaut-ticket-HEY_654-eval-calibrate.service";

test("HEY-655: the holder named to a wait for cores is the lease with the most jobs", () => {
  const { desk, world } = madeUpDesk();
  world.services = { 3: SERVICE };
  asked(desk, { pid: 4, name: "small", jobs: 2 });
  asked(desk, { pid: 3, name: "eval-calibrate", jobs: 9 });
  asked(desk, { pid: 5, name: "medium", jobs: 3 });
  asked(desk, { pid: 1, name: "check-changed", jobs: 3, wait: true });
  assert.deepEqual(present(desk.waiting()[0], "the waiting ask").holder, { name: "eval-calibrate", label: "HEY-654", jobs: 9, cores: 16 });
});

test("HEY-655: a wait for memory names no holder, and neither does one on a host that cannot be read", () => {
  const { desk, world } = madeUpDesk();
  asked(desk, { pid: 3, name: "long", jobs: 4 });
  asked(desk, { pid: 1, name: "big", jobs: 1, memoryBytes: 26 * GB, wait: true });
  assert.deepEqual([desk.waiting()[0].shortOfMemory, desk.waiting()[0].holder], [true, undefined]);
  asked(desk, { pid: 2, name: "check-changed", jobs: 12, wait: true });
  assert.equal(present(desk.waiting()[1].holder, "the holder of a wait for cores").name, "long");
  world.sample = { at: 0, unavailable: "no /proc", cores: 16, freeBytes: 0 };
  assert.equal(desk.waiting()[1].holder, undefined);
});

test("HEY-655: a wait that is short of both cores and memory names no holder", () => {
  const { desk } = madeUpDesk();
  asked(desk, { pid: 3, name: "long", jobs: 12 });
  asked(desk, { pid: 1, name: "both", jobs: 12, minJobs: 12, memoryBytes: 26 * GB, wait: true });
  assert.deepEqual([desk.waiting()[0].shortOfMemory, desk.waiting()[0].holder], [true, undefined]);
});

test("HEY-655: a wait for cores that no lease holds names no holder", () => {
  const { desk, world } = madeUpDesk();
  world.runs = 16;
  asked(desk, { pid: 1, name: "check-changed", jobs: 4, minJobs: 4, wait: true });
  assert.deepEqual([desk.waiting().length, desk.waiting()[0].holder], [1, undefined]);
});
