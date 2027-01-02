/**
 * HEY-697, steps 2 and 3: the callers of a run's terminal ask the context's terminals and take their pane ids from them. The terminals here are the double, with a pane id herdr would never give, so a caller that
 * still builds a herdr command line, or a pane id of its own, shows. Nothing here starts a program.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { runTemporaryName } from "../../test-host/session-temporary.ts";
import { agentStarted, shellStarted } from "../background-work/background-transcript-fixture.ts";
import { transcriptBackground } from "../background-work/transcript-background.ts";
import { cancelLimitMenu, paneAllowance } from "../claude-account/allowance/limit-menu.ts";
import { typeIntoPane } from "../pane-screen/pool-pane-input.ts";
import { readPaneTail } from "../pane-screen/pool-pane-read.ts";
import { tellPaperworkHold } from "../paperwork/waiting-note.ts";
import { herdrName } from "../pool/pool.ts";
import { closesSettled, closeWorkspaceLater } from "../pool/pool-close.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { sendToAgentAsync } from "../pool-resume/agent-pane.ts";
import { reseatMoved } from "../pool-resume/moved-workspaces.ts";
import { declineSafetyPrompt, readPane } from "../pool-resume/pool-decline.ts";
import { reseatRuns } from "../pool-resume/pool-reseat.ts";
import { close } from "../pool-settle/run-end.ts";
import { ensureSession, startAgent } from "../pool-start/agent-pane-start.ts";
import { isClosedOrGone } from "../pool-start/pool-drain.ts";
import { readoptRuns } from "../pool-start/pool-readopt.ts";
import { keepRunsCapped } from "../pool-start/pool-readopt/run-caps.ts";
import { settleSessions } from "../pool-start/pool-sessions.ts";
import { didAnswerStartDialog } from "../pool-start/start-dialogs.ts";
import { holdOnBarePane } from "../pool-watch/board-runs/board-run-reseat.ts";
import { watchStall } from "../pool-watch/run-stops/run-stall.ts";
import { watch } from "../pool-watch/running-watch.ts";
import { replace } from "../queue/queue-entries-and-outcomes.ts";
import { sweepRunTemporary } from "../run-environment/run-isolation.ts";
import { raisePanes } from "../run-scope/cap-pane.ts";
import { openPanes } from "../run-scope/end-left-scopes/open-panes.ts";
import { runUnitName } from "../run-scope/scope.ts";
import type { ScopeSeams } from "../run-scope/scope.types.ts";
import { tellStalledCommand } from "../stalled-commands/pool-tell.ts";
import type { Rig, RigOptions, Seat } from "./callers-terminals.types.ts";
import type { ListedAgent, Terminals } from "./index.types.ts";
import { terminalsFixture } from "./terminals-fixture.ts";

const KEY = "NBF-1";
const NAME = herdrName(KEY);
/** The pane these terminals name for `w1`. */
const PANE = "w1:p7";
const paneOf = (workspace: string): string => `${workspace}:p7`;
const placeOf = (pane?: string) => ({ name: NAME, dir: "/work/x", folder: "/work/x", repos: [], ...(pane !== undefined && { pane }) });
const listedRun = (status: ListedAgent["status"], workspace = "w1"): ListedAgent[] => [{ label: NAME, status, workspace }];

test("HEY-697: every close of a run's terminal asks the terminals", async () => {
  const held = rig();
  closeWorkspaceLater(held.context, "w7");
  await closesSettled(held.context);
  seated(held, { phase: "finished", outcome: { kind: "needs-human", reason: "asks" } });
  await close(held.context, KEY);
  await isClosedOrGone(held.context, seated(held, { workspace: "w9" }), "for the update");
  assert.deepEqual(held.asked, [["close", "w7"], ["close", "w1"], ["close", "w9"]]);
  assert.deepEqual(held.herdr, []);
});

test("HEY-697: a leftover talk session is found among the occupants and closed", async () => {
  const held = rig({ occupants: [{ workspace: "w4", label: NAME, name: null, session: null, status: "idle" }] });
  held.made.store.set(replace(held.made.store.get(), KEY, (entry) => ({ ...entry, talk: true })));
  await settleSessions(held.context);
  assert.deepEqual(held.asked, [["occupants"], ["close", "w4"]]);
  assert.deepEqual(held.herdr, []);
});

test("HEY-697: a re-seated run is given the terminals' pane id", () => {
  const held = rig();
  seated(held);
  reseatMoved(held.context, listedRun("idle", "w9"));
  assert.equal(held.made.entry(KEY).pane, "w9:p7");
});

test("HEY-697: a start and the check of the server ask the terminals", async () => {
  const held = rig();
  await ensureSession(held.context);
  const opened = await startAgent(held.context, placeOf(), { env: { A: "1" }, tail: ["--x"], what: KEY });
  assert.deepEqual(held.asked, [["ready"], ["start", NAME, "/work/x", { A: "1" }, ["--x"], KEY]]);
  assert.equal(held.double.at(opened.pane).label, NAME);
  assert.deepEqual(held.herdr, []);
});

test("HEY-697: a pass of the watch asks the listing as the watch, and the session ids", async () => {
  const held = rig({ sessions: new Map([["w1", "sess"]]) });
  await watch(held.context);
  assert.deepEqual(held.asked, [["list", { watch: true }], ["sessions"]]);
  assert.equal(held.context.claudeSessions.get("w1"), "sess");
  assert.deepEqual(held.herdr, []);
});

test("HEY-697: a run started again with its environment is closed, started and listed on the terminals", async () => {
  const held = rig({ listed: listedRun("working", "w1") });
  const entry = seated(held, { workspace: "w9", pane: "w9:p7" });
  held.context.claudeSessions.set("w9", "sess");
  held.context.reseating.set(NAME, { key: entry.ticket.key, note: { at: 0, environment: "missing" } as never });
  await reseatRuns(held.context);
  assert.deepEqual(held.asked.map(([operation]) => operation), ["close", "start", "list"]);
  assert.deepEqual(held.herdr, []);
});

test("HEY-697: a run with no workspace on record is looked for in the terminals' listing", async () => {
  const held = rig({ listed: listedRun("working", "w5") });
  const entry = seated(held, { workspace: undefined });
  held.context.reseating.set(NAME, { key: entry.ticket.key, note: { at: 0, environment: "missing" } as never });
  await reseatRuns(held.context);
  assert.deepEqual(held.asked[0], ["list"]);
});

test("HEY-697: a board run in a bare pane is closed, started again and listed on the terminals", async () => {
  const held = rig({ listed: listedRun("working") });
  held.context.claudeSessions.set("w9", "sess");
  held.made.herdr.envs.set("w9:p7", {});
  await holdOnBarePane(held.context, { quick: false, place: placeOf("w9:p7"), workspace: "w9", seen: "idle", waiting: false, stopsToAsk: false, ownsFolder: false, isUnderWay: () => true,
    launch: () => ({ env: {}, what: "the new-ticket run", flags: () => [] }), beforeClose: () => noStep, record: noStep, fail: noStep });
  assert.deepEqual(held.asked.map(([operation]) => operation), ["close", "start", "list"]);
});

test("HEY-697: the sweep of the run directories asks the terminals' listing, quietly", async () => {
  const base = join(temporaryDirectory("callers-terminals-"), "tmp-base");
  mkdirSync(join(base, runTemporaryName("reviewer-gone")), { recursive: true, mode: 0o700 });
  const held = rig({ deps: { privateTmpBase: base, now: () => Date.now() } });
  await sweepRunTemporary(held.context, { pause: async () => {}, pressure: () => null, now: Date.now } as never);
  assert.deepEqual(held.asked.map(([operation, options]) => [operation, Object.keys(options as object)]), [["list", ["say"]]]);
  assert.deepEqual(held.herdr, []);
});

test("HEY-697: the minute's upkeep lists on the terminals and scopes the pane they name", async () => {
  const held = rig({ deps: { runScopes: scopeSeams() }, listed: listedRun("working") });
  seated(held);
  await keepRunsCapped(held.context);
  const shell = ["shellPid", PANE];
  assert.deepEqual(held.asked, [["list"], shell, ["panes"], shell, ["panes"], shell]);
  assert.deepEqual(held.herdr, []);
});

test("HEY-697: a safety prompt is read, declined and explained on the terminals", async () => {
  const held = rig();
  const entry = seated(held);
  await readPane(held.context, placeOf(PANE));
  await declineSafetyPrompt(held.context, entry, { place: placeOf(PANE), prompt: { kind: "safety", command: "rm x", warning: "" } as never });
  assert.deepEqual(held.asked, [["read", PANE, { part: "screen" }], ["press", PANE, ["esc"]], ["prompt", PANE, "resent"]]);
  assert.deepEqual(held.herdr, []);
});

test("HEY-697: the limit menu is read and cancelled on the terminals", async () => {
  const held = rig({ screen: "You've hit your limit\n1. Stop and wait for limit to reset\n2. Switch to usage credits\n\nEsc to cancel" });
  await paneAllowance(held.context, seated(held), placeOf(PANE));
  assert.equal(await cancelLimitMenu(held.context, placeOf(PANE)), true);
  const screen = ["read", PANE, { part: "screen" }];
  assert.deepEqual(held.asked, [screen, screen, ["press", PANE, ["esc"]]]);
  assert.deepEqual(held.herdr, []);
});

test("HEY-697: what a person types and reads goes through the terminals", async () => {
  const held = rig();
  seated(held);
  await typeIntoPane(held.context, KEY, { kind: "keys", keys: ["down", "enter"] });
  await readPaneTail(held.context, KEY, 40);
  assert.deepEqual(held.asked, [["press", PANE, ["down", "enter"]], ["read", PANE, { part: "screen" }], ["read", PANE, { part: "history", lines: 40 }]]);
  assert.deepEqual(held.herdr, []);
});

test("HEY-697: a start dialog is read and answered on the terminals", async () => {
  const held = rig({ screen: "Is this a project you created or one you trust?\n/work/x" });
  held.context.startedHere.add(NAME);
  await didAnswerStartDialog(held.context, placeOf(PANE));
  assert.deepEqual(held.asked, [["read", PANE, { part: "screen" }], ["press", PANE, ["down", "enter"]]]);
  assert.deepEqual(held.herdr, []);
});

test("HEY-697: the stall watch reads the screen's last lines on the terminals", async () => {
  const held = rig();
  await watchStall(held.context, seated(held, { working: { waiting: true, reason: "the tests run" } as never }), "idle");
  assert.deepEqual(held.asked, [["read", PANE, { part: "screenTail", lines: 6 }]]);
  assert.deepEqual(held.herdr, []);
});

test("HEY-697: the panes raised and read as open, and their shells, are the terminals'", async () => {
  const held = rig({ deps: { runScopes: scopeSeams() } });
  await raisePanes(held.context);
  await openPanes(held.context, scopeSeams());
  assert.deepEqual(held.asked, [["panes"], ["shellPid", PANE], ["panes"], ["shellPid", PANE]]);
  assert.deepEqual(held.herdr, []);
});

test("HEY-697: a pane's environment and its Claude's start ask the terminals for Claude's pid", async () => {
  const held = rig({ deps: { paneEnv: undefined, paneClaudeStart: undefined } as never });
  assert.equal(await held.context.paneEnv(PANE), null);
  assert.equal(await held.context.paneClaudeStart(PANE), null);
  assert.deepEqual(held.asked, [["claudePid", PANE], ["claudePid", PANE]]);
  assert.deepEqual(held.herdr, []);
});

test("HEY-697: runs read again after a restart are listed on the terminals and take their pane id", async () => {
  const held = rig({ listed: listedRun("working") });
  seated(held, { phase: "starting", workspace: undefined, pane: undefined });
  await readoptRuns(held.context);
  assert.deepEqual(held.asked[0], ["list"]);
  assert.equal(held.made.entry(KEY).pane, PANE);
});

test("HEY-697: paperwork is told after the terminals say the run is idle, at the pane they name", async () => {
  const host = createFakeCodeHost("worker-bot");
  const head = "a".repeat(40);
  const { url } = host.seedPull("a11ign/nbl-ui-netbox", 1, { head, settled: true, trust: "inside" });
  const misses = [{ kind: "region" as const, what: "a line is missing", add: "Outside-Region: x" }];
  const held = rig({ deps: { codeHost: host, paperwork: async () => ({ head, misses, unchecked: [] }) }, listed: listedRun("idle") });
  held.context.reviewerReposts.set(`${url}@${head}`, { blocked: { misses } } as never);
  const entry = seated(held, { pane: undefined, opened: [{ repo: "nbl-ui-netbox", url }] });
  await tellPaperworkHold({ context: held.context, entry, reads: new Map([[url, { state: "open", head } as never]]), isStillWaiting: () => true });
  assert.deepEqual(held.asked, [["list"], ["list"], ["read", PANE, { part: "screen" }], ["prompt", PANE, "resent"]]);
  assert.deepEqual(held.herdr, []);
});

test("HEY-697: a prompt to a run with no pane on record goes to the pane the terminals name", async () => {
  const held = rig({ listed: listedRun("idle") });
  await sendToAgentAsync(held.context, placeOf(), "hello");
  assert.deepEqual(held.asked, [["list"], ["read", PANE, { part: "screen" }], ["prompt", PANE]]);
  assert.deepEqual(held.herdr, []);
});

test("HEY-697: background work and a stalled command ask about the pane the terminals name", async () => {
  const asked: string[] = [];
  const held = rig({ deps: { paneClaudeStart: async (pane) => { asked.push(pane); return null; } } });
  mkdirSync(join(held.context.transcripts, "project"), { recursive: true });
  writeFileSync(join(held.context.transcripts, "project", "sess.jsonl"), `${[...agentStarted, ...shellStarted].join("\n")}\n`);
  held.context.claudeSessions.set("w1", "sess");
  const entry = seated(held, { pane: undefined, working: { waiting: true, reason: "the tests run" } as never });
  await transcriptBackground(held.context, entry);
  await tellStalledCommand(held.context, runUnitName(entry.ticket.key), { task: "b5005kl0z", text: "stood still" });
  assert.deepEqual(asked, [PANE, PANE]);
});

const noStep = () => {};

/** Run scopes that are read as nothing but a shell `111` in a run scope, and change nothing. */
function scopeSeams(): ScopeSeams {
  return {
    busctl: async () => {}, isLoaded: async () => true, wait: async () => {}, write: () => {}, list: () => [], scopes: async () => [],
    read: (path) => {
      if (path === "/proc/111/cgroup") return "0::/x/agent-org-run-NBF_1-5.scope\n";
      throw new Error("not there");
    },
  };
}

/** What answers the recorded herdr call of `commandArguments`: a shell for a process ask, and no panes otherwise. */
const answerOf = (commandArguments: readonly string[]): string =>
  JSON.stringify({ result: commandArguments.includes("process-info") ? { process_info: { shell_pid: 111 } } : { panes: [] } });

/**
 * A context whose terminals are the double, each operation recorded, and whose herdr calls are recorded apart: nothing may reach them.
 * @param given what the context is built with
 */
function rig(given: RigOptions = {}): Rig {
  const { deps: dependencies = {}, listed = [], occupants = [], sessions = new Map<string, string>(), screen = "" } = given;
  const made = poolFixture({ keys: [KEY], max: 1 });
  const double = terminalsFixture();
  const asked: unknown[][] = [];
  const noted = <Result>(call: unknown[], result: Result): Result => { asked.push(call); return result; };
  const terminals: Terminals = {
    ...double.terminals,
    paneOf,
    ready: () => noted(["ready"], double.terminals.ready()),
    list: (options) => noted(options === undefined ? ["list"] : ["list", options], Promise.resolve(listed)),
    sessions: () => noted(["sessions"], Promise.resolve(sessions)),
    occupants: () => noted(["occupants"], Promise.resolve(occupants)),
    close: (workspace) => noted(["close", workspace], Promise.resolve()),
    panes: () => noted(["panes"], Promise.resolve([PANE])),
    read: (pane, what) => noted(["read", pane, what], Promise.resolve(screen)),
    prompt: (pane, _text, options) => noted(["prompt", pane, ...(options?.resent === true ? ["resent"] : [])], Promise.resolve()),
    press: (pane, keys) => noted(["press", pane, keys], Promise.resolve()),
    shellPid: (pane) => noted(["shellPid", pane], Promise.resolve(111)),
    claudePid: (pane) => noted(["claudePid", pane], Promise.resolve(null)),
    start: (order) => noted(["start", order.name, order.folder, order.env, order.agentArguments, order.what], double.terminals.start(order)),
  };
  const herdr: string[][] = [];
  const recorded = async (commandArguments: string[]): Promise<string> => {
    herdr.push(commandArguments);
    return answerOf(commandArguments);
  };
  const context = newPoolContext(made.store, made.deps({ herdrAsync: recorded, wait: async () => {}, trustDirs: () => {}, ...dependencies }));
  Object.assign(context, { terminals, herdr: () => { throw new Error("the synchronous herdr was asked"); }, herdrAsync: recorded, herdrCall: recorded, herdrProbe: recorded });
  return { made, context, double, asked, herdr };
}

/** The queued ticket's entry in the queue of `made`, changed to `seat`: running in workspace `w1` unless it says otherwise. */
function seated({ made }: Rig, seat: Seat = {}) {
  made.store.set(replace(made.store.get(), KEY, (entry) => ({ ...entry, phase: "running", workspace: "w1", pane: PANE, startedAt: 0, ...seat })));
  return made.entry(KEY);
}
