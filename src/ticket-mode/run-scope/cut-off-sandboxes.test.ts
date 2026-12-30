/** HEY-610: the board ends a review's sandbox whose outside has gone */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Sample } from "../host-pressure/sample.types.ts";
import { hostSample } from "../host-pressure/samples.test.support.ts";
import { endCutOffSandboxes } from "./cut-off-sandboxes.ts";

const SCOPE = "agent-org-run-reviewer_3173-1.scope";
const RUN = "agent-org-run-HEY_1-1.scope";

/** The scopes `named` as a look shows them. */
const lookAt = (...named: string[]): Sample => hostSample({ scopes: named.map((scope) => ({ scope, unit: scope.slice(0, scope.lastIndexOf("-")), bytes: 1, cpuUsec: null, swapBytes: 0 })) });

const status = (pid: number, parent: number, inner: string): string => `Name:\tbash\nPPid:\t${parent}\nNSpid:\t${pid}${inner}\n`;

/** A host where each scope of `members` lists its pids, `statuses` says each one's and `cgroups` its parents'. */
function host(members: Record<string, number[]>, statuses: Record<number, string>, cgroups: Record<number, string>) {
  const files = new Map<string, string>();
  for (const [scope, pids] of Object.entries(members)) files.set(`/slice/${scope}/cgroup.procs`, `${pids.join("\n")}\n`);
  for (const [pid, text] of Object.entries(statuses)) files.set(`/proc/${pid}/status`, text);
  for (const [pid, scope] of Object.entries(cgroups)) files.set(`/proc/${pid}/cgroup`, `0::/user.slice/${scope}\n`);
  const killed: number[] = [];
  const logged: string[] = [];
  const read = async (path: string): Promise<string> => {
    const text = files.get(path);
    if (text === undefined) throw new Error(`no ${path}`);
    return text;
  };
  const seams = { sliceDir: async () => "/slice", read, kill: (pid: number) => void killed.push(pid), log: (line: string) => void logged.push(line) };
  return { seams, killed, logged };
}

const CUT_OFF = { statuses: { 10: status(10, 1, "\t1") }, cgroups: { 1: "init.scope" } };

test("HEY-610: the first process of a sandbox adopted from outside the review's scope is killed", async () => {
  const { seams, killed, logged } = host({ [SCOPE]: [10] }, CUT_OFF.statuses, CUT_OFF.cgroups);
  await endCutOffSandboxes(seams, lookAt(SCOPE));
  assert.deepEqual(killed, [10]);
  assert.deepEqual(logged, [`jobserver: ended the sandbox of process 10 in ${SCOPE}: what started it is gone`]);
});

test("HEY-610: a sandbox whose outside is in the scope, what is below its first process and what is in no sandbox are left", async () => {
  const statuses = { 20: status(20, 9, "\t1"), 30: status(30, 1, "\t2"), 40: status(40, 1, ""), 1: status(1, 0, "") };
  const { seams, killed } = host({ [SCOPE]: [9, 20, 30, 40, 1] }, statuses, { 9: SCOPE, 1: "init.scope", 0: "init.scope" });
  await endCutOffSandboxes(seams, lookAt(SCOPE));
  assert.deepEqual(killed, []);
});

test("HEY-610: a sandbox inside a sandbox whose outside has gone is judged by its own parent", async () => {
  const { seams, killed } = host({ [SCOPE]: [10, 11] }, { 10: status(10, 1, "\t1"), 11: status(11, 10, "\t2\t1") }, { 1: "init.scope", 10: SCOPE });
  await endCutOffSandboxes(seams, lookAt(SCOPE));
  assert.deepEqual(killed, [10]);
});

test("HEY-610: only a review's scope is looked at", async () => {
  const { seams, killed } = host({ [RUN]: [10] }, CUT_OFF.statuses, CUT_OFF.cgroups);
  await endCutOffSandboxes(seams, lookAt(RUN));
  assert.deepEqual(killed, []);
});

test("HEY-610: a read that fails ends nothing", async () => {
  const noParent = host({ [SCOPE]: [10] }, CUT_OFF.statuses, {});
  await endCutOffSandboxes(noParent.seams, lookAt(SCOPE));
  const noStatus = host({ [SCOPE]: [10] }, {}, CUT_OFF.cgroups);
  await endCutOffSandboxes(noStatus.seams, lookAt(SCOPE));
  const noScope = host({}, CUT_OFF.statuses, CUT_OFF.cgroups);
  await endCutOffSandboxes(noScope.seams, lookAt(SCOPE));
  await endCutOffSandboxes({ ...noScope.seams, sliceDir: async () => null }, lookAt(SCOPE));
  await endCutOffSandboxes({ ...noScope.seams, sliceDir: () => Promise.reject(new Error("no slice")) }, lookAt(SCOPE));
  await endCutOffSandboxes(noScope.seams, { at: 0, unavailable: "no", cores: 1, freeBytes: 0 });
  assert.deepEqual([...noParent.killed, ...noStatus.killed, ...noScope.killed], []);
});
