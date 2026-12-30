/** HEY-612: the `agent` and `commands` groups of a run's scope, and the scope a process in one of them is in */
import assert from "node:assert/strict";
import { test } from "node:test";

import { isScopeSubGroup, makeCommandsGroup, scopeCgroupOf, sliceCgroupOf, unitNameOfCgroup } from "./commands-limit.ts";
import { fakeHost, inHerdr } from "./scope-fixture.ts";
import type { RefuseWrite } from "./scope-fixture.types.ts";

const SCOPE = "/runs.slice/agent-org-run-HEY_612-1.scope";

test("HEY-612: a process in a group of a scope is in that scope, and no other cgroup is taken for a group", () => {
  for (const group of ["agent", "commands"]) {
    assert.deepEqual([scopeCgroupOf(`${SCOPE}/${group}`), unitNameOfCgroup(`${SCOPE}/${group}`), isScopeSubGroup(`${SCOPE}/${group}`)], [SCOPE, "agent-org-run-HEY_612-1.scope", true]);
  }
  for (const own of [SCOPE, `${SCOPE}/other`, `${SCOPE}/agent/below`, "/app.slice/commands", "/app.slice/a.service/agent"]) {
    assert.deepEqual([scopeCgroupOf(own), isScopeSubGroup(own)], [own, false], own);
  }
  assert.equal(unitNameOfCgroup("/app.slice/a.service"), "a.service");
});

const made = (refuseWrite?: RefuseWrite) => fakeHost({ 10: { ...inHerdr(), cgroup: SCOPE } }, { hasGroups: true, refuseWrite });

test("HEY-612: a process born while the others were moved is moved too, and the controller asked for again", async () => {
  let asked = 0;
  const host = made((path) => (path.endsWith("/cgroup.subtree_control") && ++asked === 1 ? "EBUSY" : undefined));
  await makeCommandsGroup(host.seams, SCOPE);
  assert.equal(asked, 2);
  assert.equal(host.files.get(`${SCOPE}/commands/memory.max`), "4294967296");
});

test("HEY-612: a controller refused five times is thrown, and no limit is written", async () => {
  let asked = 0;
  const host = made((path) => (path.endsWith("/cgroup.subtree_control") ? `EBUSY ${++asked}` : undefined));
  await assert.rejects(makeCommandsGroup(host.seams, SCOPE), /EBUSY 5/);
  assert.deepEqual([...host.files], []);
});

test("HEY-612: a process that cannot be moved, as one that ended, does not stop the others", async () => {
  const host = fakeHost({ 10: { ...inHerdr(), cgroup: SCOPE }, 11: { ...inHerdr(), cgroup: SCOPE } }, { hasGroups: true });
  const { seams } = host;
  const write = (path: string, text: string): void => {
    if (text === "10") {
      host.processes[10].cgroup = "/elsewhere";
      throw new Error("ESRCH");
    }
    seams.write(path, text);
  };
  await makeCommandsGroup({ ...seams, write }, SCOPE);
  assert.equal(host.processes[11].cgroup, `${SCOPE}/agent`);
});

test("HEY-612: a host whose seams make no group gets none", async () => {
  const host = fakeHost({ 10: { ...inHerdr(), cgroup: SCOPE } });
  await makeCommandsGroup(host.seams, SCOPE);
  assert.equal(host.processes[10].cgroup, SCOPE);
});

test("HEY-612: a command's scope is beside the run's scope, in its slice, also for a process in a group of it", () => {
  assert.deepEqual([`${SCOPE}/commands`, SCOPE].map(sliceCgroupOf), ["/runs.slice", "/runs.slice"]);
});
