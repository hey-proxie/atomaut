/**
 * HEY-244: the board ends the run scopes a finished run left. Each case is the scopes of a fake host, the open panes' shells, and the run folders of a temporary state directory; what the pass stops is what the fake `StopUnit` was asked.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { logged } from "../pool-tracker/pool-blocker-cleared.test.support.ts";
import { endLeftScopes, leftScopes } from "./end-left-scopes.ts";
import type { ScopesBoardSetup, ShellFixture } from "./end-left-scopes.types.ts";
import { nameOf } from "./end-left-scopes/scope-names.ts";
import { endReviewerScopes } from "./end-reviewer-scopes.ts";
import type { ScopeSeams, SliceScope } from "./scope.types.ts";
import { fakeHost, inHerdr } from "./scope-fixture.ts";

const SLICE = "/user.slice/agent-org-runs.slice";
/** The shell of a run's pane, in the `scope` a test puts it in. */
const shellIn = (scope: string): ShellFixture => ({ ...inHerdr(), cgroup: `${SLICE}/${scope}`, environ: "" });

const HEY_227_RUN = "agent-org-run-HEY_227-1797800000000.scope";
const HEY_227_OLD_RUN = "agent-org-run-HEY_227-1797700000000.scope";
const HEY_227_CMD = "agent-org-run-HEY_227-cmd-1797800500000123.scope";
const HEY_227_OLD_CMD = "agent-org-run-HEY_227-cmd-1797700500000123.scope";
const HEY_226_CMD = "agent-org-run-HEY_226-cmd-1797806722842477917.scope";
const HEY_237_RUN = "agent-org-run-HEY_237-1797820988023.scope";
const REVIEWER = "agent-org-run-reviewer_2540-1797856724574.scope";
const STRANGER = "agent-org-run-HOSTTEST_1-1797800000000.scope";

/** Passes over the board of `setup` three times, and asserts that nothing was stopped. */
async function assertSpared(setup: ScopesBoardSetup): Promise<void> {
  const made = await pass(setup, 3);
  assert.deepEqual(made.stopped, []);
}

/** A board over the host of `setup`, passed over `passes` times: what it was asked to stop, the scopes left and the log. */
async function pass(setup: ScopesBoardSetup, passes = 1) {
  const { failed = [], stoppedAtCap = false, scopes, shells, folders = ["HEY-227", "HEY-226", "HEY-237"], live: runs = [], refuse, listFails = false, shellFails, closesAfterListing, sessions = {}, commands = {}, writers = [], publish, failedPasses = [], closedFrom, lingers = false, gonePasses = [], processes: held = 3 } = setup;
  let passNumber = 0;
  const stateDirectory = temporaryDirectory("left-scopes-");
  for (const folder of folders) mkdirSync(join(stateDirectory, "tickets", folder), { recursive: true });
  const live = [...scopes];
  const processes = Object.fromEntries(Object.values(shells).map((shell, at) => [4000 + at, shell]));
  const host = fakeHost(processes);
  const stopped: string[] = [];
  const cleared: string[] = [];
  const environs = new Map(Object.values(shells).map((shell, at) => [4000 + at, shell.environ]));
  const seams: ScopeSeams = {
    ...host.seams,
    isLoaded: async () => !gonePasses.includes(passNumber),
    read: (path) => {
      if (!path.endsWith("/environ")) return host.seams.read(path);
      const processId = present(/^\/proc\/(\d+)\//.exec(path), "the process id in the path")[1];
      return environs.get(Number(processId)) ?? "";
    },
    busctl: async (commandArguments) => {
      const at = commandArguments.indexOf("StopUnit");
      if (at === -1) return host.seams.busctl(commandArguments);
      if (gonePasses.includes(passNumber)) throw new Error(`Call failed: Unit ${commandArguments[at + 2]} not loaded.`);
      if (refuse !== undefined) throw new Error(refuse);
      stopped.push(commandArguments[at + 2]);
      if (!lingers) live.splice(live.indexOf(commandArguments[at + 2]), 1);
    },
    resetFailed: async (unit) => void cleared.push(unit),
    scopes: async (): Promise<SliceScope[]> => live.map((name) => ({ name, processes: held, ...(failed.includes(name) && { failed: { result: stoppedAtCap ? "oom-kill" : "timeout", peakBytes: stoppedAtCap ? 2 : 1, capBytes: 2 } }), ...(sessions[name] !== undefined && { sessions: sessions[name] }), ...(commands[name] !== undefined && { commands: commands[name] }) })),
  };
  const panes = Object.keys(shells);
  const paneList = (): string => {
    if (listFails || failedPasses.includes(passNumber)) throw new Error("herdr is not answering");
    const open = closedFrom !== undefined && passNumber >= closedFrom ? [] : panes;
    return JSON.stringify({ result: { panes: open.map((pane_id) => ({ pane_id })) } });
  };
  const herdrCall = async (commandArguments: readonly string[]): Promise<string> => {
    if (commandArguments.includes("list")) return paneList();
    const pane = commandArguments[commandArguments.indexOf("--pane") + 1];
    if (pane === shellFails) throw new Error("herdr is not answering");
    if (pane === closesAfterListing) throw Object.assign(new Error("Command failed: herdr pane process-info"), { stderr: '{"error":{"code":"pane_not_found","message":"pane not found"}}' });
    return JSON.stringify({ result: { process_info: { shell_pid: 4000 + panes.indexOf(pane) } } });
  };
  const store = { get: () => ({ entries: entriesOf(runs, setup), writers, publish }) };
  const context = { deps: { runScopes: seams }, settings: { stateDir: stateDirectory, worktreeRoot: join(stateDirectory, "w"), herdrSession: "s" }, herdrCall, store } as unknown as PoolContext;
  const lines = await logged(async () => {
    for (passNumber = 0; passNumber < passes; passNumber += 1) await endLeftScopes(context);
    await endOneReview(context, setup);
  });
  return { stopped, cleared, lines, live };
}

/** The queue's entries: the `runs` under way, and the `waiting` runs of the setup, whose ended turn says they wait on a background check. */
function entriesOf(runs: readonly string[], { waiting = [] }: ScopesBoardSetup) {
  const outcome = { kind: "working", reason: "r", waitingOn: "its background check" };
  return [...runs.map((key) => ({ ticket: { key }, phase: "running" })), ...waiting.map((key) => ({ ticket: { key }, phase: "running", outcome }))];
}

/** The end of the reviewer's review on the board of `context`, when the setup's `reviewEnds` says one ends. */
async function endOneReview(context: PoolContext, { reviewEnds }: ScopesBoardSetup): Promise<void> {
  if (!reviewEnds) return;
  const { unit } = present(nameOf(REVIEWER), "the reviewer's scope name");
  await endReviewerScopes(context, new Set([unit]));
}

test("a run's scope with no open pane's shell, a command's scope of a run with no pane, and a command's scope older than the run's current scope are stopped", async () => {
  const made = await pass({
    scopes: [HEY_227_RUN, HEY_227_CMD, HEY_226_CMD, HEY_237_RUN, HEY_227_OLD_RUN, HEY_227_OLD_CMD],
    shells: { "p:1": shellIn(HEY_237_RUN) },
  });
  assert.deepEqual(made.stopped.toSorted(compareCodeUnits), [HEY_227_CMD, HEY_227_OLD_CMD, HEY_227_OLD_RUN, HEY_227_RUN, HEY_226_CMD].toSorted(compareCodeUnits));
  assert.ok(made.lines.some((line) => line.includes("HEY-227: ended its left scope agent-org-run-HEY_227-1797800000000.scope, which held 3 processes")), made.lines.join(""));
});

test("HEY-612: a pane whose shell is in the `agent` group of its run's scope is an open pane of that scope", async () => {
  const made = await pass({ scopes: [HEY_237_RUN, HEY_227_RUN], shells: { "p:1": shellIn(`${HEY_237_RUN}/agent`) } });
  assert.deepEqual(made.stopped, [HEY_227_RUN]);
});

test("a live run's scope, its newer command's scope and a parked run's are spared; so is a unit this board has no folder for", async () => {
  const made = await pass({
    scopes: [HEY_227_RUN, HEY_227_CMD, HEY_237_RUN, REVIEWER, STRANGER],
    shells: { "p:1": shellIn(HEY_227_RUN), "p:2": shellIn(HEY_237_RUN) },
  });
  assert.deepEqual(made.stopped, []);
});

test("a command's scope older than the scope the open pane's shell is in belongs to an earlier run, and is stopped; the run's newer one is not", async () => {
  const made = await pass({ scopes: [HEY_227_RUN, HEY_227_CMD, HEY_227_OLD_CMD], shells: { "p:1": shellIn(HEY_227_RUN) } });
  assert.deepEqual(made.stopped, [HEY_227_OLD_CMD]);
});

test("a unit with an open pane whose shell is in no run scope yet (its scope is being made) is spared, whatever its scopes are", async () => {
  const unscoped = { ...inHerdr(), environ: "HOME=/h\0ATOMAUT_RUN_UNIT=agent-org-run-HEY_227\0" };
  const made = await pass({ scopes: [HEY_227_OLD_RUN, HEY_227_CMD], shells: { "p:1": unscoped } });
  assert.deepEqual(made.stopped, []);
});

test("a run the queue holds as live is spared when herdr lists no pane for it: its own scopes, and its commands' scopes that no pane's scope is newer than", async () => {
  const made = await pass({ scopes: [HEY_227_RUN, HEY_227_OLD_RUN, HEY_227_CMD, HEY_227_OLD_CMD, HEY_226_CMD], shells: {}, live: ["HEY-227"] });
  assert.deepEqual(made.stopped, [HEY_226_CMD], "only a unit that the queue does not hold as live is stopped");
});

test("a live run whose pane's shell is in a newer scope has its older command scopes stopped, and its own scopes spared", async () => {
  const made = await pass({ scopes: [HEY_227_RUN, HEY_227_OLD_RUN, HEY_227_CMD, HEY_227_OLD_CMD], shells: { "p:1": shellIn(HEY_227_RUN) }, live: ["HEY-227"] });
  assert.deepEqual(made.stopped, [HEY_227_OLD_CMD]);
});

test("a scope made after the listing is not in it, and is not stopped", async () => {
  const stateDirectory = temporaryDirectory("left-scopes-");
  mkdirSync(join(stateDirectory, "tickets", "HEY-227"), { recursive: true });
  const listed = [HEY_227_OLD_RUN];
  const stopped: string[] = [];
  const host = fakeHost({ 4000: shellIn(HEY_237_RUN) });
  const seams: ScopeSeams = { ...host.seams, isLoaded: async () => false, busctl: async (commandArguments) => { stopped.push(commandArguments[commandArguments.indexOf("StopUnit") + 2]); }, scopes: async () => [...listed].map((name) => ({ name, processes: 1 })) };
  const herdrCall = async (commandArguments: readonly string[]): Promise<string> => {
    listed.push(HEY_227_RUN);
    if (commandArguments.includes("list")) return JSON.stringify({ result: { panes: [{ pane_id: "p:1" }] } });
    return JSON.stringify({ result: { process_info: { shell_pid: 4000 } } });
  };
  const context = { deps: { runScopes: seams }, settings: { stateDir: stateDirectory, worktreeRoot: stateDirectory, herdrSession: "s" }, herdrCall, store: { get: () => ({ entries: [] }) } } as unknown as PoolContext;
  await logged(() => endLeftScopes(context));
  assert.deepEqual(stopped, [HEY_227_OLD_RUN]);
});

test("when the panes cannot be listed, or one pane's shell cannot be read, nothing is stopped, and the log says so once", async () => {
  const scopes = [HEY_227_RUN, HEY_227_CMD];
  const unlistedPanes = await pass({ scopes, shells: { "p:1": shellIn(HEY_237_RUN) }, listFails: true }, 2);
  assert.deepEqual(unlistedPanes.stopped, []);
  assert.equal(unlistedPanes.lines.filter((line) => line.includes("nothing was stopped")).length, 1, unlistedPanes.lines.join(""));
  const noShell = await pass({ scopes, shells: { "p:1": shellIn(HEY_237_RUN), "p:2": shellIn(HEY_227_RUN) }, shellFails: "p:2" });
  assert.deepEqual(noShell.stopped, []);
});

test("a pane that closes after the listing is no open pane: the pass goes on, spares the runs whose panes are open, and logs no failure", async () => {
  const shells = { "p:1": shellIn(HEY_237_RUN), "p:2": shellIn(HEY_227_RUN) };
  const { stopped, lines } = await pass({ scopes: [HEY_237_RUN, HEY_227_RUN], shells, closesAfterListing: "p:2" });
  assert.deepEqual(stopped, [HEY_227_RUN]);
  assert.equal(lines.filter((line) => line.includes("were not checked")).length, 0, lines.join(""));
});

test("a stop the manager refuses is logged once for the scope and tried again at the next pass", async () => {
  const made = await pass({ scopes: [HEY_227_RUN], shells: { "p:1": shellIn(HEY_237_RUN) }, refuse: "Access denied" }, 3);
  assert.equal(made.lines.filter((line) => line.includes(`its left scope ${HEY_227_RUN} (3 processes) was not ended (Access denied)`)).length, 1, made.lines.join(""));
  assert.deepEqual(made.live, [HEY_227_RUN]);
});

test("HEY-486: a stop that finds the scope gone logs nothing", async () => {
  const made = await pass({ scopes: [HEY_227_RUN], shells: { "p:1": shellIn(HEY_237_RUN) }, gonePasses: [0] });
  assert.deepEqual(made.lines, []);
});

test("HEY-486: a scope found gone does not silence a refusal at a later pass", async () => {
  const made = await pass({ scopes: [HEY_227_RUN], shells: { "p:1": shellIn(HEY_237_RUN) }, gonePasses: [0], refuse: "Access denied" }, 2);
  assert.deepEqual(made.lines.map((line) => line.includes("was not ended (Access denied)")), [true], made.lines.join(""));
});

test("a board given no runScopes, or seams with no scopes read, stops nothing", async () => {
  const context = { deps: {}, settings: { stateDir: temporaryDirectory("left-scopes-") }, store: { get: () => ({ entries: [] }) } } as unknown as PoolContext;
  assert.deepEqual(await logged(() => endLeftScopes(context)), []);
  assert.deepEqual(leftScopes([{ name: HEY_227_RUN, processes: 1 }], { scopes: new Set(), unscopedUnits: new Set() }, { units: new Set(), live: new Set(), session: "s", seen: new Set() }), []);
});

const WRITER_RUN = "agent-org-run-t_writer_w1-1797856724574.scope";
const PUBLISH_RUN = "agent-org-run-t_publish_p1-1797856724574.scope";
const REVIEWER_CMD = "agent-org-run-reviewer_2540-cmd-1797856800000123.scope";

test("HEY-292: a finished reviewer's leftover command is stopped at the second pass that finds no pane for it, and the log names the scope and what it held, once", async () => {
  const facts = { scopes: [REVIEWER], shells: {}, sessions: { [REVIEWER]: ["s"] }, commands: { [REVIEWER]: ["codex-linux-san", "zsh", "rg", "head"] } };
  const first = await pass(facts);
  assert.deepEqual(first.stopped, [], "one pane listing does not end a review");
  const made = await pass(facts, 2);
  assert.deepEqual(made.stopped, [REVIEWER]);
  assert.deepEqual(made.lines.filter((line) => line.includes("ended its left scope")).map((line) => line.slice(line.indexOf("reviewer_2540:")).trim()), [`reviewer_2540: ended its left scope ${REVIEWER}, which held 3 processes (codex-linux-san, zsh, rg, head)`]);
  const slow = await pass({ ...facts, lingers: true }, 4);
  assert.equal(slow.stopped.length, 3, "asked again while the scope is still there");
  assert.equal(slow.lines.filter((line) => line.includes("ended its left scope")).length, 1, slow.lines.join(""));
});

test("HEY-559: a left scope that outlives its stop is said to have been sent SIGKILL, once", async () => {
  const made = await pass({ scopes: [REVIEWER], shells: {}, folders: [], sessions: { [REVIEWER]: ["s"] }, lingers: true }, 4);
  assert.equal(made.lines.filter((line) => line.includes(`${REVIEWER} had not ended 10 s after SIGTERM, so SIGKILL was sent`)).length, 1, made.lines.join(""));
});

test("HEY-292: a finished reviewer's command scope, and a finished new-ticket run's and publish run's scopes, are stopped the same way", async () => {
  const scopes = [REVIEWER_CMD, WRITER_RUN, PUBLISH_RUN];
  const sessions = Object.fromEntries(scopes.map((scope) => [scope, ["s"]]));
  const made = await pass({ scopes, shells: {}, sessions, writers: [{ id: "w1", phase: "finished" }], publish: { id: "p1", phase: "finished" } }, 2);
  assert.deepEqual(made.stopped.toSorted(compareCodeUnits), scopes.toSorted(compareCodeUnits));
});

test("HEY-292: a scope the board cannot show to be its own and left is not stopped", async () => {
  await assertSpared({ scopes: [REVIEWER], shells: { "p:1": shellIn(REVIEWER) }, sessions: { [REVIEWER]: ["s"] } });
  for (const named of [["other"], ["s", "other"], []]) await assertSpared({ scopes: [REVIEWER], shells: {}, sessions: { [REVIEWER]: named } });
  await assertSpared({ scopes: [STRANGER], shells: {}, sessions: { [STRANGER]: ["s"] } });
  for (const phase of ["starting", "running"]) await assertSpared({ scopes: [WRITER_RUN], shells: {}, sessions: { [WRITER_RUN]: ["s"] }, writers: [{ id: "w1", phase }] });
  await assertSpared({ scopes: [PUBLISH_RUN], shells: {}, sessions: { [PUBLISH_RUN]: ["s"] }, publish: { id: "p1", phase: "running" } });
});

test("HEY-292: a pane list that fails after one pass found a reviewer's scope left stops nothing", async () => {
  const made = await pass({ scopes: [REVIEWER], shells: {}, sessions: { [REVIEWER]: ["s"] }, failedPasses: [1] }, 2);
  assert.deepEqual(made.stopped, []);
});

test("HEY-292: a scope this instance saw in a pane is its own, though its processes name no session", async () => {
  const made = await pass({ scopes: [REVIEWER], shells: { "p:1": shellIn(REVIEWER) }, closedFrom: 1 }, 3);
  assert.deepEqual(made.stopped, [REVIEWER]);
});

test("HEY-292: a ticket's kept process is a unit of its own and is never named by the pass, even when a listing holds it", async () => {
  const kept = "atomaut-ticket-HEY_227-server.service";
  const made = await pass({ scopes: [HEY_227_RUN, kept], shells: {}, sessions: { [kept]: ["s"] } }, 3);
  assert.deepEqual([made.stopped, made.live], [[HEY_227_RUN], [kept]]);
});

test("HEY-467: a command's failed scope is cleared at the second pass and never stopped, even when the panes cannot be read", async () => {
  const made = await pass({ scopes: [HEY_226_CMD], failed: [HEY_226_CMD], shells: {}, listFails: true }, 2);
  assert.deepEqual([made.stopped, made.cleared], [[], [HEY_226_CMD]]);
  const listed = await pass({ scopes: [HEY_226_CMD], failed: [HEY_226_CMD], shells: {} }, 2);
  assert.deepEqual(listed.stopped, []);
});

test("HEY-467: a finished run's command stopped for memory is said in the board's own log", async () => {
  const made = await pass({ scopes: [HEY_226_CMD], failed: [HEY_226_CMD], shells: {}, stoppedAtCap: true }, 2);
  assert.ok(made.lines.some((line) => line.includes("was stopped for memory")), made.lines.join(""));
});

test("HEY-559: a worker's background check that its wait points to survives the end of its turn, three passes and the end of a review, with its pane listed and with none", async () => {
  const facts = { scopes: [HEY_227_RUN, HEY_227_CMD], waiting: ["HEY-227"], reviewEnds: true };
  await assertSpared({ ...facts, shells: { "p:1": shellIn(HEY_227_RUN) } });
  await assertSpared({ ...facts, shells: {} });
});

test("HEY-559: a leftover reviewer scope found at start is ended at the minute pass after it, and one with an open pane is not", async () => {
  const live = "agent-org-run-reviewer_2541-1797856724574.scope";
  const made = await pass({ scopes: [REVIEWER, live], shells: { "p:1": shellIn(live) }, sessions: { [REVIEWER]: ["s"], [live]: ["s"] } }, 2);
  assert.deepEqual(made.stopped, [REVIEWER]);
});

const HEY_227_BARE = "agent-org-run-HEY_227-bare-1797800000000.scope";
const HEY_227_OLD_BARE = "agent-org-run-HEY_227-bare-1797700000000.scope";

test("HEY-676: a live run's bare scope is spared; one older than the run's current scope is ended", async () => {
  const made = await pass({ scopes: [HEY_227_RUN, HEY_227_BARE, HEY_227_OLD_BARE], shells: { "p:1": shellIn(HEY_227_RUN) } });
  assert.deepEqual(made.stopped, [HEY_227_OLD_BARE]);
});

test("HEY-676: a finished run's bare scope is ended with its run's scope, and a run the queue holds keeps it with no pane", async () => {
  const finished = await pass({ scopes: [HEY_227_BARE, HEY_227_RUN], shells: {} });
  assert.deepEqual(finished.stopped.toSorted(compareCodeUnits), [HEY_227_BARE, HEY_227_RUN].toSorted(compareCodeUnits));
  await assertSpared({ scopes: [HEY_227_BARE], shells: {}, live: ["HEY-227"] });
});

test("HEY-676: ending a bare scope that holds its keeper alone is not said; one that holds more is", async () => {
  const quiet = await pass({ scopes: [HEY_227_BARE], shells: {}, commands: { [HEY_227_BARE]: ["sleep"] }, processes: 1 });
  assert.deepEqual([quiet.stopped, quiet.lines.filter((line) => line.includes("ended its left scope"))], [[HEY_227_BARE], []]);
  const held = await pass({ scopes: [HEY_227_BARE], shells: {}, commands: { [HEY_227_BARE]: ["sleep", "node"] } });
  assert.equal(held.lines.filter((line) => line.includes(`ended its left scope ${HEY_227_BARE}`)).length, 1, held.lines.join(""));
});

test("HEY-676: a folderless run's bare scope is the board's once its run's scope was seen in a pane, whatever sessions its processes name", async () => {
  const bare = REVIEWER.replace(/-(\d+)\.scope$/, "-bare-$1.scope");
  const made = await pass({ scopes: [REVIEWER, bare], shells: { "p:1": shellIn(REVIEWER) }, closedFrom: 1, sessions: { [bare]: ["another"] } }, 3);
  assert.deepEqual(made.stopped.toSorted(compareCodeUnits), [REVIEWER, bare].toSorted(compareCodeUnits));
});
