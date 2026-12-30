/** HEY-610: the host's pid of a command in a sandbox, whose own pid namespace knows it by another number */
import assert from "node:assert/strict";
import { readlinkSync } from "node:fs";
import { test } from "node:test";

import { isProcessLive } from "../service.ts";
import { innermostPid, isUnseenPid, livePidReads, sandboxPids, UNSEEN_PID } from "./sandbox-pid.ts";
import type { PidReads } from "./sandbox-pid.types.ts";

const BOARD = "pid:[1]";
const namespaces: Record<number, string> = { 900: BOARD, 1001: "pid:[11]", 1002: "pid:[12]", 1003: "pid:[13]", 1004: "pid:[12]" };
const inner: Record<number, number> = { 900: 900, 1001: 21, 1002: 21, 1003: 21, 1004: 22 };

/** Three sandboxes that each have a process 21, and the board's own process. */
const reads: PidReads = {
  namespace: async (pid) => (pid === "self" ? BOARD : (namespaces[pid] ?? null)),
  pids: async () => Object.keys(namespaces).map(Number),
  status: async (pid) => `Name:\tnode\nNSpid:\t${pid}\t${inner[pid]}\nPPid:\t1\n`,
};

test("HEY-610: the pid is found among sandboxes that use the same inner one", async () => {
  const hostPid = sandboxPids(reads);
  assert.deepEqual(await Promise.all(["pid:[11]", "pid:[12]", "pid:[13]"].map((namespace) => hostPid(21, namespace))), [1001, 1002, 1003]);
  assert.equal(await hostPid(22, "pid:[12]"), 1004);
});

test("HEY-610: a pid of the board's own namespace is left as it is, as on a host with no /proc", async () => {
  assert.equal(await sandboxPids(reads)(21, BOARD), 21);
  assert.equal(await sandboxPids({ ...reads, namespace: async () => null })(21, "pid:[11]"), 21);
});

test("HEY-610: a pair that cannot be found gets one pid no process has, the same each time", async () => {
  const hostPid = sandboxPids(reads);
  const [first, again, other] = [await hostPid(21, "pid:[99]"), await hostPid(21, "pid:[99]"), await hostPid(22, "pid:[99]")];
  assert.equal(first, UNSEEN_PID);
  assert.equal(again, first);
  assert.equal(other, UNSEEN_PID + 1);
  assert.ok(isUnseenPid(first));
  assert.ok(!isUnseenPid(4_194_304));
  assert.ok(isProcessLive(first), "no sweep by pid ends its lease");
});

test("HEY-610: the innermost pid is the last of NSpid, and a text with none has none", () => {
  assert.equal(innermostPid("NSpid:\t49664\t2\n"), 2);
  assert.equal(innermostPid("NSpid:\t50054\n"), 50_054);
  assert.equal(innermostPid(""), null);
});

test("HEY-610: this machine's reads find this process, and answer nothing for one that is gone", { skip: process.platform !== "linux" }, async () => {
  assert.equal(await livePidReads.namespace("self"), readlinkSync("/proc/self/ns/pid"));
  const listed = await livePidReads.pids();
  assert.ok(listed.includes(process.pid));
  assert.match(await livePidReads.status(process.pid), /^NSpid:/m);
  assert.equal(await livePidReads.namespace(UNSEEN_PID), null);
  assert.equal(await livePidReads.status(UNSEEN_PID), "");
});
