// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- herdr, busctl, /proc and the scope listing are injected; no unit of this host is read or stopped
/**
 * HEY-244: the board ends the run scopes a finished run left. Each case is the scopes of a fake host, the open panes' shells, and the run folders of a temporary state directory; what the pass stops is what the fake `StopUnit` was asked.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { logged } from "../pool-tracker/pool-blocker-cleared.test.support.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { endLeftScopes, leftScopes } from "./end-left-scopes.ts";
import { fakeHost, inHerdr } from "./scope-fixture.ts";
import type { ScopeSeams, SliceScope } from "./scope.ts";

const SLICE = "/user.slice/agent-org-runs.slice";
/** The shell of a run's pane, in the `scope` a test puts it in. */
const shellIn = (scope: string): { cgroup: string; score: number; children: number[]; environ: string } => ({ ...inHerdr(), cgroup: `${SLICE}/${scope}`, environ: "" });

const HEY_227_RUN = "agent-org-run-HEY_227-1797800000000.scope";
const HEY_227_OLD_RUN = "agent-org-run-HEY_227-1797700000000.scope";
const HEY_227_CMD = "agent-org-run-HEY_227-cmd-1797800500000123.scope";
const HEY_227_OLD_CMD = "agent-org-run-HEY_227-cmd-1797700500000123.scope";
const HEY_226_CMD = "agent-org-run-HEY_226-cmd-1797806722842477917.scope";
const HEY_237_RUN = "agent-org-run-HEY_237-1797820988023.scope";
const REVIEWER = "agent-org-run-reviewer_2540-1797856724574.scope";
const STRANGER = "agent-org-run-HOSTTEST_1-1797800000000.scope";

/**
 * What a board's host is: the `scopes` it lists, an open pane for each of the `shells`, the `folders` the board has for runs, the keys of the runs its queue holds as `live`, the reason a stop is `refuse`d,
 * whether the pane list fails (`listFails`), the pane whose shell cannot be read (`shellFails`), the pane that closes after it was listed (`closesAfterList`), the herdr sessions and the command names each scope's processes show, the new-ticket and publish runs the queue holds,
 * the passes whose pane list fails (`failedPasses`, counted from 0), the pass from which the panes are closed (`closedFrom`), and whether a stopped scope stays listed, as one still in its stop timeout does (`lingers`).
 */
type Setup = Readonly<{
  scopes: string[]; shells: Record<string, ReturnType<typeof shellIn>>; folders?: string[]; live?: string[]; refuse?: string; listFails?: boolean; shellFails?: string; closesAfterList?: string;
  sessions?: Record<string, string[]>; commands?: Record<string, string[]>; writers?: { id: string; phase: string }[]; publish?: { id: string; phase: string }; failedPasses?: number[]; closedFrom?: number; lingers?: boolean;
}>;

/** A board over the host of `setup`, passed over `passes` times: what it was asked to stop, the scopes left and the log. */
async function pass(setup: Setup, passes = 1) {
  const { scopes, shells, folders = ["HEY-227", "HEY-226", "HEY-237"], live: runs = [], refuse, listFails = false, shellFails, closesAfterList, sessions = {}, commands = {}, writers = [], publish, failedPasses = [], closedFrom, lingers = false } = setup;
  let passNumber = 0;
  const stateDir = tmpDir("left-scopes-");
  for (const folder of folders) mkdirSync(join(stateDir, "tickets", folder), { recursive: true });
  const live = [...scopes];
  const processes = Object.fromEntries(Object.values(shells).map((shell, at) => [4000 + at, shell]));
  const host = fakeHost(processes);
  const stopped: string[] = [];
  const environs = new Map(Object.values(shells).map((shell, at) => [4000 + at, shell.environ]));
  const seams: ScopeSeams = {
    ...host.seams,
    read: (path) => (path.endsWith("/environ") ? environs.get(Number(/^\/proc\/(\d+)\//.exec(path)![1])) ?? "" : host.seams.read(path)),
    busctl: async (args) => {
      const at = args.indexOf("StopUnit");
      if (at === -1) return host.seams.busctl(args);
      if (refuse !== undefined) throw new Error(refuse);
      stopped.push(args[at + 2]!);
      if (!lingers) live.splice(live.indexOf(args[at + 2]!), 1);
    },
    scopes: async (): Promise<SliceScope[]> => live.map((name) => ({ name, processes: 3, ...(sessions[name] === undefined ? {} : { sessions: sessions[name] }), ...(commands[name] === undefined ? {} : { commands: commands[name] }) })),
  };
  const panes = Object.keys(shells);
  const paneList = (): string => {
    if (listFails || failedPasses.includes(passNumber)) throw new Error("herdr is not answering");
    const open = closedFrom !== undefined && passNumber >= closedFrom ? [] : panes;
    return JSON.stringify({ result: { panes: open.map((pane_id) => ({ pane_id })) } });
  };
  const herdrCall = async (args: readonly string[]): Promise<string> => {
    if (args.includes("list")) return paneList();
    const pane = args[args.indexOf("--pane") + 1]!;
    if (pane === shellFails) throw new Error("herdr is not answering");
    if (pane === closesAfterList) throw Object.assign(new Error("Command failed: herdr pane process-info"), { stderr: '{"error":{"code":"pane_not_found","message":"pane not found"}}' });
    return JSON.stringify({ result: { process_info: { shell_pid: 4000 + panes.indexOf(pane) } } });
  };
  const store = { get: () => ({ entries: runs.map((key) => ({ ticket: { key }, phase: "running" })), writers, publish }) };
  const ctx = { deps: { runScopes: seams }, settings: { stateDir, worktreeRoot: join(stateDir, "w"), herdrSession: "s" }, herdrCall, store } as unknown as PoolContext;
  const lines = await logged(async () => { for (passNumber = 0; passNumber < passes; passNumber += 1) await endLeftScopes(ctx); });
  return { stopped, lines, live };
}

test("a run's scope with no open pane's shell, a command's scope of a run with no pane, and a command's scope older than the run's current scope are stopped", async () => {
  const made = await pass({
    scopes: [HEY_227_RUN, HEY_227_CMD, HEY_226_CMD, HEY_237_RUN, HEY_227_OLD_RUN, HEY_227_OLD_CMD],
    shells: { "p:1": shellIn(HEY_237_RUN) },
  });
  assert.deepEqual(made.stopped.sort(), [HEY_227_CMD, HEY_227_OLD_CMD, HEY_227_OLD_RUN, HEY_227_RUN, HEY_226_CMD].sort());
  assert.ok(made.lines.some((line) => line.includes("HEY-227: ended its left scope agent-org-run-HEY_227-1797800000000.scope, which held 3 processes")), made.lines.join(""));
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
  const stateDir = tmpDir("left-scopes-");
  mkdirSync(join(stateDir, "tickets", "HEY-227"), { recursive: true });
  const listed = [HEY_227_OLD_RUN];
  const stopped: string[] = [];
  const host = fakeHost({ 4000: shellIn(HEY_237_RUN) });
  const seams: ScopeSeams = { ...host.seams, busctl: async (args) => { stopped.push(args[args.indexOf("StopUnit") + 2]!); }, scopes: async () => [...listed].map((name) => ({ name, processes: 1 })) };
  const herdrCall = async (args: readonly string[]): Promise<string> => {
    listed.push(HEY_227_RUN);
    return args.includes("list") ? JSON.stringify({ result: { panes: [{ pane_id: "p:1" }] } }) : JSON.stringify({ result: { process_info: { shell_pid: 4000 } } });
  };
  const ctx = { deps: { runScopes: seams }, settings: { stateDir, worktreeRoot: stateDir, herdrSession: "s" }, herdrCall, store: { get: () => ({ entries: [] }) } } as unknown as PoolContext;
  await logged(() => endLeftScopes(ctx));
  assert.deepEqual(stopped, [HEY_227_OLD_RUN]);
});

test("when the panes cannot be listed, or one pane's shell cannot be read, nothing is stopped, and the log says so once", async () => {
  const scopes = [HEY_227_RUN, HEY_227_CMD];
  const noList = await pass({ scopes, shells: { "p:1": shellIn(HEY_237_RUN) }, listFails: true }, 2);
  assert.deepEqual(noList.stopped, []);
  assert.equal(noList.lines.filter((line) => line.includes("nothing was stopped")).length, 1, noList.lines.join(""));
  const noShell = await pass({ scopes, shells: { "p:1": shellIn(HEY_237_RUN), "p:2": shellIn(HEY_227_RUN) }, shellFails: "p:2" });
  assert.deepEqual(noShell.stopped, []);
});

test("a pane that closes after the listing is no open pane: the pass goes on, spares the runs whose panes are open, and logs no failure", async () => {
  const shells = { "p:1": shellIn(HEY_237_RUN), "p:2": shellIn(HEY_227_RUN) };
  const { stopped, lines } = await pass({ scopes: [HEY_237_RUN, HEY_227_RUN], shells, closesAfterList: "p:2" });
  assert.deepEqual(stopped, [HEY_227_RUN]);
  assert.equal(lines.filter((line) => line.includes("were not checked")).length, 0, lines.join(""));
});

test("a stop the manager refuses is logged once for the scope and tried again at the next pass", async () => {
  const made = await pass({ scopes: [HEY_227_RUN], shells: { "p:1": shellIn(HEY_237_RUN) }, refuse: "Access denied" }, 3);
  assert.equal(made.lines.filter((line) => line.includes(`its left scope ${HEY_227_RUN} (3 processes) was not ended (Access denied)`)).length, 1, made.lines.join(""));
  assert.deepEqual(made.live, [HEY_227_RUN]);
});

test("a board given no runScopes, or seams with no scopes read, stops nothing", async () => {
  const ctx = { deps: {}, settings: { stateDir: tmpDir("left-scopes-") }, store: { get: () => ({ entries: [] }) } } as unknown as PoolContext;
  assert.deepEqual(await logged(() => endLeftScopes(ctx)), []);
  assert.deepEqual(leftScopes([{ name: HEY_227_RUN, processes: 1 }], { scopes: new Set(), unscopedUnits: new Set() }, { units: new Set(), live: new Set(), session: "s", seen: new Set() }), []);
});

const WRITER_RUN = "agent-org-run-t_writer_w1-1797856724574.scope";
const PUBLISH_RUN = "agent-org-run-t_publish_p1-1797856724574.scope";
const REVIEWER_CMD = "agent-org-run-reviewer_2540-cmd-1797856800000123.scope";

test("HEY-292: a finished reviewer's leftover command is stopped at the second pass that finds no pane for it, and the log names the scope and what it held, once", async () => {
  const facts = { scopes: [REVIEWER], shells: {}, sessions: { [REVIEWER]: ["s"] }, commands: { [REVIEWER]: ["codex-linux-san", "zsh", "rg", "head"] } };
  assert.deepEqual((await pass(facts)).stopped, [], "one pane listing does not end a review");
  const made = await pass(facts, 2);
  assert.deepEqual(made.stopped, [REVIEWER]);
  assert.deepEqual(made.lines.filter((line) => line.includes("ended its left scope")).map((line) => line.slice(line.indexOf("reviewer_2540:")).trim()), [`reviewer_2540: ended its left scope ${REVIEWER}, which held 3 processes (codex-linux-san, zsh, rg, head)`]);
  const slow = await pass({ ...facts, lingers: true }, 4);
  assert.equal(slow.stopped.length, 3, "asked again while the scope is still there");
  assert.equal(slow.lines.filter((line) => line.includes("ended its left scope")).length, 1, slow.lines.join(""));
});

test("HEY-292: a finished reviewer's command scope, and a finished new-ticket run's and publish run's scopes, are stopped the same way", async () => {
  const scopes = [REVIEWER_CMD, WRITER_RUN, PUBLISH_RUN];
  const sessions = Object.fromEntries(scopes.map((scope) => [scope, ["s"]]));
  const made = await pass({ scopes, shells: {}, sessions, writers: [{ id: "w1", phase: "finished" }], publish: { id: "p1", phase: "finished" } }, 2);
  assert.deepEqual(made.stopped.sort(), [...scopes].sort());
});

test("HEY-292: a scope the board cannot show to be its own and left is not stopped", async () => {
  const spared = async (setup: Setup) => assert.deepEqual((await pass(setup, 3)).stopped, []);
  await spared({ scopes: [REVIEWER], shells: { "p:1": shellIn(REVIEWER) }, sessions: { [REVIEWER]: ["s"] } });
  for (const named of [["other"], ["s", "other"], []]) await spared({ scopes: [REVIEWER], shells: {}, sessions: { [REVIEWER]: named } });
  await spared({ scopes: [STRANGER], shells: {}, sessions: { [STRANGER]: ["s"] } });
  for (const phase of ["starting", "running"]) await spared({ scopes: [WRITER_RUN], shells: {}, sessions: { [WRITER_RUN]: ["s"] }, writers: [{ id: "w1", phase }] });
  await spared({ scopes: [PUBLISH_RUN], shells: {}, sessions: { [PUBLISH_RUN]: ["s"] }, publish: { id: "p1", phase: "running" } });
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
