/** HEY-141: a run's pane is moved into a scope of its own, with what already runs under it; HEY-143: no scope has a memory cap */
import assert from "node:assert/strict";
import { test } from "node:test";

import { paneIdsOf, shellPidOf } from "./herdr-answers.ts";
import { liftCapsArguments, PROCESS_ENDED_FIRST, raiseTree, runUnitName, scopeShell, startScopeArguments } from "./scope.ts";
import type { IsLoaded, RunShell } from "./scope.types.ts";
import { fakeHost, HERDR_CGROUP, inHerdr } from "./scope-fixture.ts";

const RUN = { unit: "agent-org-run-HEY_141", at: 100, shellPid: 10, session: "board" };
const SCOPE = "agent-org-run-HEY_141-100.scope";

test("HEY-141: a run's unit name keeps its id in one part, with every other character written `_`", () => {
  assert.equal(runUnitName("HEY-141"), "agent-org-run-HEY_141");
  assert.equal(runUnitName("t-nbf 1/é.2"), "agent-org-run-t_nbf_1__.2");
});

test("HEY-143: the scope is in the runs slice with no memory limit, outlives a killed process, and ends with herdr", () => {
  assert.deepEqual(startScopeArguments(SCOPE, 10), [
    "--user", "call", "org.freedesktop.systemd1", "/org/freedesktop/systemd1", "org.freedesktop.systemd1.Manager", "StartTransientUnit", "ssa(sv)a(sa(sv))", SCOPE, "fail", "7",
    "PIDs", "au", "1", "10",
    "Slice", "s", "agent-org-runs.slice",
    "OOMPolicy", "s", "continue",
    "PartOf", "as", "1", "atomaut-herdr.service",
    "Delegate", "b", "true",
    "CollectMode", "s", "inactive-or-failed",
    "CPUWeight", "t", "10000",
    "0",
  ]);
});

test("HEY-141: herdr's process-info names the pane's shell; anything else names none", () => {
  assert.equal(shellPidOf(JSON.stringify({ result: { process_info: { shell_pid: 1_155_746 } } })), 1_155_746);
  assert.equal(shellPidOf(JSON.stringify({ result: { process_info: {} } })), null);
  assert.equal(shellPidOf(JSON.stringify({ result: { process_info: { shell_pid: 0 } } })), null);
  assert.equal(shellPidOf("not json"), null);
});

test("HEY-141: a shell is moved into its scope, and its score raised to 500", async () => {
  const host = fakeHost({ 10: inHerdr() });
  assert.equal(await scopeShell(host.seams, RUN), null);
  assert.deepEqual(host.calls, [startScopeArguments(SCOPE, 10)]);
  assert.ok(host.processes[10].cgroup.endsWith(`/agent-org-runs.slice/${SCOPE}`));
  assert.equal(host.processes[10].score, 500);
});

test("HEY-141: what already runs under the shell is moved too, at every depth, and its score raised but never lowered", async () => {
  const host = fakeHost({ 10: inHerdr(11), 11: inHerdr(12, 13), 12: { ...inHerdr(), score: 800 }, 13: inHerdr(14), 14: inHerdr() });
  assert.equal(await scopeShell(host.seams, RUN), null);
  const moved = Object.entries(host.processes).filter(([, p]) => p.cgroup.endsWith(`/${SCOPE}`)).map(([pid]) => Number(pid));
  assert.deepEqual(moved, [10, 11, 12, 13, 14]);
  assert.deepEqual(Object.values(host.processes).map((p) => p.score), [500, 500, 800, 500, 500]);
});

test("HEY-141: a process already in a scope of its own keeps it", async () => {
  const own = "/user.slice/app.slice/run-u7.scope";
  const host = fakeHost({ 10: inHerdr(11), 11: { cgroup: own, score: 200, children: [] } });
  assert.equal(await scopeShell(host.seams, RUN), null);
  assert.equal(host.processes[11].cgroup, own);
  assert.equal(host.calls.length, 1, "no attach");
});

test("HEY-141: a shell already in a run's scope gets no second one, and nothing is moved when all under it moved", async () => {
  const cgroup = "/user.slice/agent-org-runs.slice/agent-org-run-HEY_141-7.scope";
  const host = fakeHost({ 10: { cgroup, score: 500, children: [11] }, 11: { cgroup, score: 500, children: [] } });
  assert.equal(await scopeShell(host.seams, RUN), null);
  assert.deepEqual(host.calls, [liftCapsArguments("agent-org-run-HEY_141-7.scope")]);
});

test("HEY-143: the lift takes both memory limits off the scope until the next boot", () => {
  assert.deepEqual(liftCapsArguments(SCOPE).slice(5), ["SetUnitProperties", "sba(sv)", SCOPE, "true", "2", "MemoryMax", "t", "18446744073709551615", "MemorySwapMax", "t", "18446744073709551615"]);
});

test("HEY-143: a cap that cannot be lifted is said, and what was left outside still joins the scope", async () => {
  const cgroup = "/user.slice/agent-org-runs.slice/agent-org-run-HEY_141-7.scope";
  const host = fakeHost({ 10: { cgroup, score: 500, children: [11] }, 11: inHerdr() }, { refuse: (commandArguments) => (commandArguments.includes("SetUnitProperties") ? "Access denied" : undefined) });
  assert.equal(await scopeShell(host.seams, RUN), "a memory cap of an earlier release may still be on the run's scope (Access denied)");
  assert.equal(host.processes[11].cgroup.endsWith("/agent-org-run-HEY_141-7.scope"), true);
});

/** What is said of a shell in a run's scope whose cap lift is refused, when the manager answers `isLoaded`. */
async function saidOfRefusedLift(isLoaded: IsLoaded): Promise<string | null> {
  const host = fakeHost({ 10: { cgroup: "/a/agent-org-run-HEY_141-7.scope", score: 500, children: [] } }, { refuse: () => "Access denied", isLoaded });
  return scopeShell(host.seams, RUN);
}

test("HEY-486: a cap that cannot be lifted off a scope that is gone is not said; one whose load state cannot be read is", async () => {
  assert.equal(await saidOfRefusedLift(async (unit) => unit !== "agent-org-run-HEY_141-7.scope"), null);
  assert.equal(await saidOfRefusedLift(async () => { throw new Error("Failed to connect to bus"); }), "a memory cap of an earlier release may still be on the run's scope (Access denied)");
});

test("HEY-141: a capping cut short is finished: what still runs in herdr's cgroup joins the shell's scope", async () => {
  const cgroup = "/user.slice/agent-org-runs.slice/agent-org-run-HEY_141-7.scope";
  const host = fakeHost({ 10: { cgroup, score: 500, children: [11] }, 11: inHerdr(12), 12: inHerdr() });
  assert.equal(await scopeShell(host.seams, RUN), null);
  assert.deepEqual(host.calls.slice(1).map((commandArguments) => [commandArguments[5], commandArguments[7], commandArguments.at(-1)]), [["AttachProcessesToUnit", "agent-org-run-HEY_141-7.scope", "11"], ["AttachProcessesToUnit", "agent-org-run-HEY_141-7.scope", "12"]]);
  assert.deepEqual([host.processes[11].score, host.processes[12].score], [500, 500]);
});

test("HEY-141: raising a pane raises its shell and all under it, and moves nothing", async () => {
  const host = fakeHost({ 10: inHerdr(11), 11: inHerdr() });
  await raiseTree(host.seams, 10);
  assert.deepEqual(Object.values(host.processes).map((p) => [p.cgroup, p.score]), [[HERDR_CGROUP, 500], [HERDR_CGROUP, 500]]);
  assert.deepEqual(host.calls, []);
});

test("HEY-141: herdr's pane list names the panes; anything else names none", () => {
  assert.deepEqual(paneIdsOf(JSON.stringify({ result: { panes: [{ pane_id: "w1:p1" }, {}, { pane_id: "w2:p1" }] } })), ["w1:p1", "w2:p1"]);
  assert.deepEqual(paneIdsOf(JSON.stringify({ result: {} })), []);
  assert.deepEqual(paneIdsOf("not json"), []);
});

test("HEY-141: a refused scope still raises the scores, and says the run is not in a scope", async () => {
  const host = fakeHost({ 10: inHerdr(11), 11: inHerdr() }, { refuse: () => "Failed to connect to bus" });
  assert.equal(await scopeShell(host.seams, RUN), "run scope not made (Failed to connect to bus); the run is not in a scope");
  assert.deepEqual(Object.values(host.processes).map((p) => [p.cgroup, p.score]), [[HERDR_CGROUP, 500], [HERDR_CGROUP, 500]]);
  assert.equal(host.calls.length, 1, "nothing is attached to a scope that was not made");
});

test("HEY-141: a shell the manager never moves is not taken for scoped", async () => {
  const host = fakeHost({ 10: inHerdr() });
  const problem = await scopeShell({ ...host.seams, busctl: async () => {} }, RUN);
  assert.equal(problem, `run scope not made (the shell did not move into ${SCOPE}); the run is not in a scope`);
});

test("HEY-141: a process that cannot be attached is said; one that ended meanwhile is not", async () => {
  const stuck = fakeHost({ 10: inHerdr(11), 11: inHerdr() }, { refuse: (commandArguments) => (commandArguments.includes("AttachProcessesToUnit") ? "Permission denied" : undefined) });
  assert.equal(await scopeShell(stuck.seams, RUN), "a process of the run stayed outside its run scope (Permission denied), so it is not in a scope");
  const gone = fakeHost({ 10: inHerdr(11), 11: inHerdr() }, {
    refuse: (commandArguments) => {
      if (!commandArguments.includes("AttachProcessesToUnit")) return undefined;
      delete gone.processes[11];
      return "No such process";
    },
  });
  assert.equal(await scopeShell(gone.seams, RUN), null);
});

const NO_PROCESS = "Call failed: Failed to set unit properties: No such process";

/** What is said of a shell that ended before the scope call, which is refused for `refusal`. */
async function saidOfEndedShell(refusal: string): Promise<string | null> {
  const host = fakeHost({ 10: inHerdr() }, { refuse: () => { delete host.processes[10]; return refusal; } });
  return scopeShell(host.seams, RUN);
}

test("HEY-465: a shell that ended before the scope was asked for is nothing to put in one", async () => {
  assert.equal(await saidOfEndedShell(NO_PROCESS), PROCESS_ENDED_FIRST);
});

test("HEY-465: a shell that cannot be read and was refused for another reason is not in a scope", async () => {
  assert.equal(await saidOfEndedShell("Failed to connect to bus"), "run scope not made (Failed to connect to bus); the run is not in a scope");
});

const REVIEW: RunShell = { unit: "agent-org-run-reviewer_3173", at: 9, shellPid: 10, session: "board" };

test("HEY-610: a reviewer's scope starts capped at 6 GB with no swap, and keeps its cap at the next pass; a ticket run's does neither", async () => {
  const host = fakeHost({ 10: inHerdr() });
  assert.equal(await scopeShell(host.seams, REVIEW), null);
  const [started] = host.calls;
  const property = (name: string) => started.slice(started.indexOf(name) + 1, started.indexOf(name) + 3);
  assert.deepEqual([property("MemoryMax"), property("MemorySwapMax")], [["t", String(6 * 1024 ** 3)], ["t", "0"]]);
  assert.equal(started[started.indexOf("fail") + 1], "8", "the count of its properties holds the two");
  assert.equal(await scopeShell(host.seams, REVIEW), null);
  assert.equal(host.calls.length, 1, "no cap is lifted");
  assert.ok(!startScopeArguments(SCOPE, 10).includes("MemoryMax"));
});

const RUNS = "/user.slice/agent.slice/agent-org.slice/agent-org-runs.slice";
const GROUP = `${RUNS}/${SCOPE}`;
const LIMITS = [[`${GROUP}/cgroup.subtree_control`, "+memory"], [`${GROUP}/commands/memory.max`, "4294967296"], [`${GROUP}/commands/memory.swap.max`, "2147483648"]];

test("HEY-612: a run's scope gets an `agent` group, with all that runs in it, and a `commands` group of 4 GiB and 2 GiB of swap", async () => {
  const host = fakeHost({ 10: inHerdr(11), 11: inHerdr() }, { hasGroups: true });
  assert.equal(await scopeShell(host.seams, RUN), null);
  assert.deepEqual(host.groups, [`${GROUP}/agent`, `${GROUP}/commands`]);
  assert.deepEqual([...host.files], LIMITS);
  assert.deepEqual([host.processes[10].cgroup, host.processes[11].cgroup], [`${GROUP}/agent`, `${GROUP}/agent`]);
});

test("HEY-612: a second pass, over a shell in a group of the scope, makes no second scope and leaves its commands where they are", async () => {
  const host = fakeHost({ 10: inHerdr(11), 11: inHerdr() }, { hasGroups: true });
  await scopeShell(host.seams, RUN);
  host.processes[11].cgroup = `${GROUP}/commands`;
  host.calls.length = 0;
  assert.equal(await scopeShell(host.seams, { ...RUN, at: 200 }), null);
  assert.deepEqual(host.calls, [liftCapsArguments(SCOPE)]);
  assert.equal(host.processes[11].cgroup, `${GROUP}/commands`);
});

test("HEY-612: a process left in herdr's cgroup is attached to the scope's `agent` group", async () => {
  const host = fakeHost({ 10: { cgroup: `${GROUP}/agent`, score: 500, children: [11] }, 11: inHerdr() }, { hasGroups: true });
  assert.equal(await scopeShell(host.seams, RUN), null);
  assert.equal(host.processes[11].cgroup, `${GROUP}/agent`);
  assert.deepEqual(host.calls.at(-1)?.slice(5), ["AttachProcessesToUnit", "ssau", SCOPE, "/agent", "1", "11"]);
});

test("HEY-612: a scope an earlier release made gets its groups at the next pass", async () => {
  const host = fakeHost({ 10: { cgroup: GROUP, score: 500, children: [] } }, { hasGroups: true });
  assert.equal(await scopeShell(host.seams, RUN), null);
  assert.equal(host.processes[10].cgroup, `${GROUP}/agent`);
  assert.deepEqual([...host.files], LIMITS);
});

test("HEY-612: a reviewer's scope gets no groups: its cap is the whole scope's (HEY-610)", async () => {
  const host = fakeHost({ 10: inHerdr() }, { hasGroups: true });
  assert.equal(await scopeShell(host.seams, { ...RUN, unit: "agent-org-run-reviewer_7" }), null);
  assert.equal(await scopeShell(host.seams, { ...RUN, unit: "agent-org-run-reviewer_7" }), null);
  assert.deepEqual([host.groups, [...host.files]], [[], []]);
  assert.equal(host.processes[10].cgroup, `${RUNS}/agent-org-run-reviewer_7-100.scope`);
});

const noMemory = (path: string): string | undefined => (path.endsWith("/cgroup.subtree_control") ? "ENOENT: no memory controller" : undefined);

test("HEY-612: groups that cannot be made are said, and what runs under the shell is still in the scope", async () => {
  const host = fakeHost({ 10: inHerdr(11), 11: inHerdr() }, { hasGroups: true, refuseWrite: noMemory });
  assert.equal(await scopeShell(host.seams, RUN), "the run's bare commands have no memory limit (ENOENT: no memory controller)");
  assert.ok(host.processes[11].cgroup.startsWith(GROUP));
  host.processes[11].cgroup = HERDR_CGROUP;
  assert.equal(await scopeShell(host.seams, RUN), "the run's bare commands have no memory limit (ENOENT: no memory controller)");
  assert.equal(host.processes[11].cgroup, GROUP, "and, with no groups, a process left outside joins the scope itself");
});

test("HEY-612: groups that cannot be made for a scope that is gone are not said", async () => {
  const host = fakeHost({ 10: { cgroup: GROUP, score: 500, children: [] } }, { hasGroups: true, refuseWrite: noMemory, isLoaded: async (unit) => unit !== SCOPE });
  assert.equal(await scopeShell(host.seams, RUN), null);
});

test("HEY-612: a process that stays outside the scope is said, and the scope still gets its groups", async () => {
  const host = fakeHost({ 10: inHerdr(11), 11: inHerdr() }, { hasGroups: true, refuse: (commandArguments) => (commandArguments.includes("AttachProcessesToUnit") ? "Access denied" : undefined) });
  assert.equal(await scopeShell(host.seams, RUN), "a process of the run stayed outside its run scope (Access denied), so it is not in a scope");
  assert.deepEqual([...host.files], LIMITS);
});

const BARE = "agent-org-run-HEY_141-bare-100.scope";

test("HEY-676: a run gets a bare scope beside its own, at a check's weight, with the 4 GiB and 2 GiB of swap of its bare commands, around a keeper", async () => {
  const host = fakeHost({ 10: inHerdr() }, { hasGroups: true, hasKeepers: true });
  assert.equal(await scopeShell(host.seams, RUN), null);
  assert.deepEqual(host.calls, [startScopeArguments(SCOPE, 10), startScopeArguments(BARE, 9000)]);
  assert.deepEqual(startScopeArguments(BARE, 9000).slice(7), [
    BARE, "fail", "9",
    "PIDs", "au", "1", "9000",
    "Slice", "s", "agent-org-runs.slice",
    "OOMPolicy", "s", "continue",
    "PartOf", "as", "1", "atomaut-herdr.service",
    "Delegate", "b", "true",
    "CollectMode", "s", "inactive-or-failed",
    "CPUWeight", "t", "25",
    "MemoryMax", "t", "4294967296",
    "MemorySwapMax", "t", "2147483648",
    "0",
  ]);
  assert.equal(host.processes[9000].cgroup, `${RUNS}/${BARE}`);
  assert.deepEqual(host.ended, []);
});

test("HEY-676: a bare scope that is there is kept, and one that has gone is made again", async () => {
  const host = fakeHost({ 10: inHerdr() }, { hasGroups: true, hasKeepers: true });
  await scopeShell(host.seams, RUN);
  await scopeShell(host.seams, { ...RUN, at: 200 });
  assert.deepEqual(host.keepers, [9000], "no second keeper while the first holds the scope");
  delete host.processes[9000];
  assert.equal(await scopeShell(host.seams, { ...RUN, at: 300 }), null);
  assert.deepEqual(host.calls.at(-1), startScopeArguments(BARE, 9001), "the name keeps the time of the run's scope");
});

test("HEY-676: a run scope of an earlier release, which weighs less, gets no bare scope and keeps its groups", async () => {
  const host = fakeHost({ 10: { cgroup: GROUP, score: 500, children: [] } }, { hasGroups: true, hasKeepers: true });
  assert.equal(await scopeShell(host.seams, RUN), null);
  assert.deepEqual([host.keepers, host.calls], [[], [liftCapsArguments(SCOPE)]]);
  assert.deepEqual([...host.files], LIMITS);
});

const noBare = (commandArguments: readonly string[]): string | undefined => (commandArguments.includes(BARE) ? "Access denied" : undefined);

test("HEY-676: a bare scope that is refused is said, its keeper is ended, and the run goes on in its scope with its groups", async () => {
  const host = fakeHost({ 10: inHerdr(11), 11: inHerdr() }, { hasGroups: true, hasKeepers: true, refuse: noBare });
  assert.equal(await scopeShell(host.seams, RUN), "the run's bare commands have no scope of their own (Access denied)");
  assert.deepEqual([host.ended, host.processes[11].cgroup], [[9000], `${GROUP}/agent`]);
  assert.equal(await scopeShell(host.seams, RUN), "the run's bare commands have no scope of their own (Access denied)", "the next pass tries again");
});

test("HEY-676: a bare scope that is refused for a run that has gone is not said", async () => {
  const host = fakeHost({ 10: inHerdr() }, { hasKeepers: true, refuse: noBare, isLoaded: async (unit) => unit !== SCOPE });
  assert.equal(await scopeShell(host.seams, RUN), null);
});

test("HEY-676: a reviewer gets no bare scope and no weight of its own", async () => {
  const host = fakeHost({ 10: inHerdr() }, { hasGroups: true, hasKeepers: true });
  assert.equal(await scopeShell(host.seams, REVIEW), null);
  assert.equal(await scopeShell(host.seams, REVIEW), null);
  assert.deepEqual(host.keepers, []);
  assert.ok(!host.calls[0].includes("CPUWeight"));
});
