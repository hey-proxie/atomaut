/**
 * HEY-697: what the board's callers send to herdr today, in order: which seam, the exact arguments and the time limit. A characterization: it pins the behaviour before the callers go through one interface,
 * and must pass unchanged after. Nothing here starts a program: every seam is a recorder, and the synchronous one too.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { herdrAgentName } from "../../herdr-agents/agent-start.ts";
import { present } from "../../lib/present.ts";
import { NO_SESSION_BUS, SESSION_BUS_ENV } from "../../lib/processes/session-bus.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { runTemporaryName } from "../../test-host/session-temporary.ts";
import { agentStarted, shellStarted } from "../background-work/background-transcript-fixture.ts";
import { transcriptBackground } from "../background-work/transcript-background.ts";
import { cancelLimitMenu, paneAllowance } from "../claude-account/allowance/limit-menu.ts";
import { typeIntoPane } from "../pane-screen/pool-pane-input.ts";
import { readPaneTail } from "../pane-screen/pool-pane-read.ts";
import { declineMessage } from "../pane-screen/safety-prompt/decline-message.ts";
import { tellPaperworkHold } from "../paperwork/waiting-note.ts";
import { herdrName } from "../pool/pool.ts";
import { closesSettled, closeWorkspaceLater } from "../pool/pool-close.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { offerToAgentAsync, sendToAgentAsync } from "../pool-resume/agent-pane.ts";
import { reseatMoved } from "../pool-resume/moved-workspaces.ts";
import { declineSafetyPrompt, readPane } from "../pool-resume/pool-decline.ts";
import { reseatRuns } from "../pool-resume/pool-reseat.ts";
import { RESUME_PROMPT, STARTED_AGAIN_PROMPT } from "../pool-resume/resume-prompt.ts";
import { close } from "../pool-settle/run-end.ts";
import { ensureSession, startAgent } from "../pool-start/agent-pane-start.ts";
import { isClosedOrGone } from "../pool-start/pool-drain.ts";
import { keepRunsCapped } from "../pool-start/pool-readopt/run-caps.ts";
import { settleSessions } from "../pool-start/pool-sessions.ts";
import { didAnswerStartDialog } from "../pool-start/start-dialogs.ts";
import { holdOnBarePane } from "../pool-watch/board-runs/board-run-reseat.ts";
import { watchStall } from "../pool-watch/run-stops/run-stall.ts";
import { watch } from "../pool-watch/running-watch.ts";
import { replace } from "../queue/queue-entries-and-outcomes.ts";
import { sweepRunTemporary } from "../run-environment/run-isolation.ts";
import { paneScoper, raisePanes } from "../run-scope/cap-pane.ts";
import { openPanes } from "../run-scope/end-left-scopes/open-panes.ts";
import { runUnitName } from "../run-scope/scope.ts";
import type { ScopeSeams } from "../run-scope/scope.types.ts";
import { tellStalledCommand } from "../stalled-commands/pool-tell.ts";
import { ticketDirectory, ticketFolder } from "../ticket-source/ticket-paths.ts";
import type { Reply, Rig, RigOptions, Seam, Seat, Sent } from "./callers-today.types.ts";

const KEY = "NBF-1";
const NAME = herdrName(KEY);
const PANE = "w1:p1";
/** The limit of every herdr call but `agent start`'s, and that one's. */
const CALL_MS = 30_000;
const START_MS = 90_000;
const OK = JSON.stringify({ type: "ok" });
const LIMIT_MENU = "You've hit your limit\n❯ 1. Stop and wait for limit to reset\n  2. Switch to usage credits\n\nEsc to cancel";

/** The call expected of the seam `seam` with the limit `timeoutMs`, in the board's session, `rest` following the session. */
const asked = (seam: Seam | "constructed", timeoutMs: number, ...rest: unknown[]): Sent => [seam, timeoutMs, "--session", SESSION, ...rest];
const called = (...rest: unknown[]): Sent => asked("herdrCall", CALL_MS, ...rest);
const SESSION = poolFixture().settings.herdrSession;

const placeOf = (pane?: string) => ({ name: NAME, dir: "/work/x", folder: "/work/x", repos: [], ...(pane !== undefined && { pane }) });

/** Lists the run in the fake herdr of `made` under `w1`, with `status`. */
const listRun = ({ made }: Rig, status = "idle") => made.status.set(NAME, status);

test("HEY-697: closing a workspace later is one close", async () => {
  const { context, sent } = rig();
  closeWorkspaceLater(context, "w7");
  await closesSettled(context);
  assert.deepEqual(sent, [called("workspace", "close", "w7")]);
});

test("HEY-697: closing a parked run, and closing one to stop it, are one close each", async () => {
  const held = rig();
  seated(held, { phase: "finished", outcome: { kind: "needs-human", reason: "asks" } });
  await close(held.context, KEY);
  assert.deepEqual(held.sent.splice(0), [called("workspace", "close", "w1")]);
  assert.equal(await isClosedOrGone(held.context, seated(held, { workspace: "w9" }), "for the update"), true);
  assert.deepEqual(held.sent, [called("workspace", "close", "w9")]);
});

test("HEY-697: a run whose workspace came back under another id is re-seated from the listing given, with no call", () => {
  const held = rig();
  seated(held, { workspace: "w1" });
  reseatMoved(held.context, [{ label: NAME, status: "idle", workspace: "w9" }]);
  assert.equal(held.made.entry(KEY).pane, "w9:p1");
  assert.deepEqual(held.sent, []);
});

/** The `workspace create` of a run named `NAME` in `folder`, whose shell gets `environment`. */
const created = (folder: string, environment: readonly string[]): Sent =>
  called("workspace", "create", "--label", NAME, "--no-focus", "--cwd", folder, ...[`${SESSION_BUS_ENV}=${NO_SESSION_BUS}`, ...environment].flatMap((pair) => ["--env", pair]));

const startedAgent = (...tail: string[]): Sent => asked("herdrAsync", START_MS, "agent", "start", herdrAgentName(NAME), "--kind", "claude", "--pane", PANE, "--", ...tail);

test("HEY-697: starting Claude opens the workspace, then starts the agent in its pane, again while the shell is busy", async () => {
  const held = rig();
  const fake = held.herdr.reply;
  let busy = 1;
  held.herdr.reply = (commandArguments) => {
    if (commandArguments.includes("start") && busy-- > 0) throw Object.assign(new Error("busy"), { stderr: '"agent_pane_busy"' });
    return fake(commandArguments);
  };
  await startAgent(held.context, placeOf(), { env: { A: "1" }, tail: ["--x"], what: KEY });
  assert.deepEqual(held.sent, [created("/work/x", ["A=1"]), startedAgent("--x"), startedAgent("--x")]);
});

test("HEY-697: a refused agent start asks the listing and closes the workspace it opened", async () => {
  const held = rig();
  const fake = held.herdr.reply;
  held.herdr.reply = (commandArguments) => {
    if (commandArguments.includes("start")) throw new Error("refused");
    return fake(commandArguments);
  };
  await assert.rejects(startAgent(held.context, placeOf(), { env: {}, tail: [], what: KEY }), /could not start Claude/);
  assert.deepEqual(held.sent, [created("/work/x", []), startedAgent(), called("workspace", "list"), called("workspace", "close", "w1")]);
});

test("HEY-697: the check of the session asks the probe, until the server it starts answers", async () => {
  const servers: string[] = [];
  const held = rig({ deps: { startServer: (session) => { servers.push(session); } } });
  const fake = held.herdr.reply;
  let down = 2;
  held.herdr.reply = (commandArguments) => {
    if (down-- > 0) throw new Error("no server");
    return fake(commandArguments);
  };
  await ensureSession(held.context);
  const probe = asked("herdrProbe", CALL_MS, "workspace", "list");
  assert.deepEqual(held.sent, [probe, probe, probe]);
  assert.deepEqual(servers, [SESSION]);
});

test("HEY-697: before a talk session starts, the workspaces and agents are listed and its leftover is closed", async () => {
  const held = rig();
  listRun(held);
  held.made.store.set(replace(held.made.store.get(), KEY, (entry) => ({ ...entry, talk: true })));
  await settleSessions(held.context);
  assert.deepEqual(held.sent, [called("workspace", "list"), called("agent", "list"), called("workspace", "close", "w1")]);
});

const TRUST_DIALOG = "Is this a project you created or one you trust?\n/work/x\n❯ 1. Yes, I trust this folder\n";

test("HEY-697: a start dialog is read and answered, reached by pane or by the listed workspace", async () => {
  const held = rig();
  listRun(held);
  held.made.herdr.screens.set(PANE, TRUST_DIALOG);
  held.context.startedHere.add(NAME);
  const answer = [called("agent", "read", PANE, "--source", "visible"), called("agent", "send-keys", PANE, "down", "enter")];
  await didAnswerStartDialog(held.context, placeOf(PANE));
  assert.deepEqual(held.sent.splice(0), answer);
  await didAnswerStartDialog(held.context, placeOf());
  assert.deepEqual(held.sent, [called("workspace", "list"), ...answer]);
});

const resumeFlags = (session?: string) => ["--resume", String(session)];
const noStep = () => {};
const takeNothingBack = () => noStep;

/** A bare new-ticket run sitting idle in workspace `w9`, which is to be started again. */
const bareRun = () => ({ quick: false, place: placeOf("w9:p1"), workspace: "w9", seen: "idle", waiting: false, stopsToAsk: false, ownsFolder: false, isUnderWay: () => true,
  launch: () => ({ env: { A: "1" }, what: "the new-ticket run", flags: resumeFlags }), beforeClose: takeNothingBack, record: noStep, fail: noStep });

test("HEY-697: a board run in a bare pane is closed, started again and its new pane listed", async () => {
  const held = rig();
  listRun(held, "working");
  held.made.herdr.envs.set("w9:p1", {});
  held.context.claudeSessions.set("w9", "sess");
  const run = bareRun();
  await holdOnBarePane(held.context, run);
  assert.deepEqual(held.sent, [called("workspace", "close", "w9"), created("/work/x", ["A=1"]), startedAgent(STARTED_AGAIN_PROMPT, "--resume", "sess"), called("workspace", "list")]);
});

test("HEY-697: a pass asks the two listings through the async seam, each with the read's limit", async () => {
  const held = rig();
  await watch(held.context);
  assert.deepEqual(held.sent, [asked("herdrAsync", CALL_MS, "workspace", "list"), asked("herdrAsync", CALL_MS, "agent", "list")]);
});

test("HEY-697: the stall watch of an idle run reads the last lines of its pane", async () => {
  const held = rig();
  await watchStall(held.context, seated(held), "idle");
  assert.deepEqual(held.sent, [called("pane", "read", PANE, "--source", "visible", "--lines", "6")]);
});

const PAPERWORK_PULL = "https://github.com/a11ign/nbl-ui-netbox/pull/1";
const PAPERWORK_NOTE = `No reviewer started. ${PAPERWORK_PULL} is missing 1 piece of paperwork: 1. a line is missing Add: Outside-Region: x Add all of it: edit the description, and push only for what is in a file. The review starts by itself. `
  + `\`atomaut ticket:paperwork ${PAPERWORK_PULL}\` prints the lines to add as they are to stand. Your wait is kept: when it is added, write the same working outcome again and end your turn. Change the outcome only if what you wait for has changed.`;

/** A run whose pull request has a paperwork gap recorded at its head, waiting on it. */
function heldForPaperwork() {
  const host = createFakeCodeHost("worker-bot");
  const head = "a".repeat(40);
  const { url } = host.seedPull("a11ign/nbl-ui-netbox", 1, { head, settled: true, trust: "inside" });
  const misses = [{ kind: "region" as const, what: "a line is missing", add: "Outside-Region: x" }];
  const held = rig({ deps: { codeHost: host, paperwork: async () => ({ head, misses, unchecked: [] }) } });
  held.context.reviewerReposts.set(`${url}@${head}`, { blocked: { misses } } as never);
  const entry = seated(held, { pane: undefined, opened: [{ repo: "nbl-ui-netbox", url }] });
  return { held, entry, reads: new Map([[url, { state: "open", head } as never]]) };
}

/** A context over the fixture's fake herdr, built with the `dependencies` given in `deps`, with a recorder on each seam. The seams given at construction record as `constructed`, so a caller that kept one of them shows up and starts no program. */
function rig({ deps: dependencies = {} }: RigOptions = {}): Rig {
  const made = poolFixture({ keys: [KEY], max: 1 });
  const sent: Sent[] = [];
  const herdr: Rig["herdr"] = { reply: (commandArguments) => made.herdr.run([...commandArguments]) };
  const answered = (seam: Seam | "constructed", given: Sent, commandArguments: readonly string[]): string => {
    sent.push([seam, ...given]);
    return herdr.reply(commandArguments);
  };
  const recorder = (seam: Seam | "constructed") => async (commandArguments: string[], timeoutMs: number, options?: object): Promise<string> =>
    answered(seam, [timeoutMs, ...commandArguments, ...(options === undefined ? [] : [options])], commandArguments);
  const constructed = recorder("constructed");
  const context = newPoolContext(made.store, made.deps({ herdrAsync: constructed, wait: async () => {}, trustDirs: () => {}, ...dependencies }));
  const synchronous = (commandArguments: string[], timeoutMs?: number): string => answered("herdr", [timeoutMs, ...commandArguments], commandArguments);
  Object.assign(context, { herdr: synchronous, herdrAsync: recorder("herdrAsync"), herdrCall: recorder("herdrCall"), herdrProbe: recorder("herdrProbe") });
  return { made, context, sent, herdr };
}

/** The queued ticket's entry in the queue of `made`, changed to `seat`: running in workspace `w1` unless it says otherwise. */
function seated({ made }: Rig, seat: Seat = {}) {
  made.store.set(replace(made.store.get(), KEY, (entry) => ({ ...entry, phase: "running", workspace: "w1", pane: PANE, startedAt: 0, ...seat })));
  return made.entry(KEY);
}

test("HEY-697: paperwork is told to an idle run after the listing says it is idle, then prompted", async () => {
  const { held, entry, reads } = heldForPaperwork();
  listRun(held);
  await tellPaperworkHold({ context: held.context, entry, reads, isStillWaiting: () => true });
  const list = called("workspace", "list");
  assert.deepEqual(held.sent, [list, list, called("agent", "read", PANE, "--source", "visible"), called("agent", "prompt", PANE, PAPERWORK_NOTE, { resent: true })]);
});

test("HEY-697: a prompt to an agent reads its screen first, and says when the sender sends it again", async () => {
  const held = rig();
  listRun(held);
  const screen = called("agent", "read", PANE, "--source", "visible");
  await sendToAgentAsync(held.context, placeOf(), "hello");
  assert.deepEqual(held.sent.splice(0), [called("workspace", "list"), screen, called("agent", "prompt", PANE, "hello", {})]);
  await offerToAgentAsync(held.context, placeOf(PANE), "again");
  assert.deepEqual(held.sent, [screen, called("agent", "prompt", PANE, "again", { resent: true })]);
});

test("HEY-697: a safety prompt is read, declined with esc, and the agent told why", async () => {
  const held = rig();
  const entry = seated(held);
  await readPane(held.context, placeOf(PANE));
  assert.deepEqual(held.sent.splice(0), [called("agent", "read", PANE, "--source", "visible")]);
  await declineSafetyPrompt(held.context, entry, { place: placeOf(PANE), prompt: { kind: "safety", command: "rm x", warning: "" } as never });
  const told = declineMessage(present(held.made.entry(KEY).declined, "the recorded decline"));
  assert.deepEqual(held.sent, [called("agent", "send-keys", PANE, "esc"), called("agent", "prompt", PANE, told, { resent: true })]);
});

test("HEY-697: the limit menu is read off the pane, and cancelled with esc", async () => {
  const held = rig();
  held.made.herdr.screens.set(PANE, LIMIT_MENU);
  const screen = called("agent", "read", PANE, "--source", "visible");
  await paneAllowance(held.context, seated(held), placeOf(PANE));
  assert.deepEqual(held.sent.splice(0), [screen]);
  assert.equal(await cancelLimitMenu(held.context, placeOf(PANE)), true);
  assert.deepEqual(held.sent, [screen, called("agent", "send-keys", PANE, "esc")]);
});

test("HEY-697: keys typed for a person are one send, then the screen is read", async () => {
  const held = rig();
  seated(held);
  await typeIntoPane(held.context, KEY, { kind: "keys", keys: ["down", "enter"] });
  assert.deepEqual(held.sent, [called("agent", "send-keys", PANE, "down", "enter"), called("agent", "read", PANE, "--source", "visible")]);
});

test("HEY-697: a line typed for a person reads the screen, sends it as a prompt, and reads again", async () => {
  const held = rig();
  seated(held);
  await typeIntoPane(held.context, KEY, { kind: "text", text: "go" });
  const screen = called("agent", "read", PANE, "--source", "visible");
  assert.deepEqual(held.sent, [screen, screen, called("agent", "prompt", PANE, "go", {}), screen]);
});

test("HEY-697: the pane tail is one read of the recent lines, after a listing when the run has no pane", async () => {
  const held = rig();
  listRun(held);
  seated(held, { pane: undefined });
  await readPaneTail(held.context, KEY, 40);
  assert.deepEqual(held.sent, [called("workspace", "list"), called("agent", "read", PANE, "--source", "recent", "--lines", "40")]);
});

test("HEY-697: the sweep of the run directories lists the sessions once, for a directory no run owns", async () => {
  const base = join(temporaryDirectory("callers-today-"), "tmp-base");
  mkdirSync(join(base, runTemporaryName("reviewer-gone")), { recursive: true, mode: 0o700 });
  const held = rig({ deps: { privateTmpBase: base, now: () => Date.now() } });
  await sweepRunTemporary(held.context, { pause: async () => {}, pressure: () => null, now: Date.now } as never);
  assert.deepEqual(held.sent, [called("workspace", "list")]);
});

/** Run scopes that are read as nothing but a shell `111` in a run scope, and change nothing. */
const scopeSeams = (): ScopeSeams => ({
  busctl: async () => {}, isLoaded: async () => true, wait: async () => {}, write: () => {}, list: () => [], scopes: async () => [],
  read: (path) => {
    if (path === "/proc/111/cgroup") return "0::/x/agent-org-run-NBF_1-5.scope\n";
    throw new Error("not there");
  },
});

const paneAnswers: Reply = (commandArguments) => {
  if (commandArguments.includes("process-info")) return JSON.stringify({ result: { process_info: { shell_pid: 111 } } });
  return commandArguments.includes("pane") ? JSON.stringify({ result: { panes: [{ pane_id: PANE }] } }) : OK;
};

const processInfo = called("pane", "process-info", "--pane", PANE);
const paneList = called("pane", "list");

test("HEY-697: the minute's upkeep lists the runs, names each pane's shell, and lists the panes", async () => {
  const held = rig({ deps: { runScopes: scopeSeams() } });
  listRun(held, "working");
  seated(held);
  const fake = held.herdr.reply;
  held.herdr.reply = (commandArguments) => (commandArguments.includes("pane") ? paneAnswers(commandArguments) : fake(commandArguments));
  await keepRunsCapped(held.context);
  assert.deepEqual(held.sent, [called("workspace", "list"), processInfo, paneList, processInfo, paneList, processInfo]);
});

test("HEY-697: raising the panes and reading the open ones list the panes, then ask each for its shell", async () => {
  const held = rig({ deps: { runScopes: scopeSeams() } });
  held.herdr.reply = paneAnswers;
  await raisePanes(held.context);
  assert.deepEqual(held.sent.splice(0), [paneList, processInfo]);
  await openPanes(held.context, scopeSeams());
  assert.deepEqual(held.sent, [paneList, processInfo]);
});

test("HEY-697: a reviewer's board asks the herdr it was given for the pane's shell", async () => {
  const held = rig();
  held.herdr.reply = paneAnswers;
  const scope = paneScoper({ herdrSession: SESSION, herdrCall: held.context.herdrCall, runScopes: scopeSeams() });
  await scope("reviewer-one", PANE);
  assert.deepEqual(held.sent, [processInfo]);
});

test("HEY-697: the board's own read of a pane's environment and of its Claude's start ask for the pane's process", async () => {
  const held = ownReaders();
  assert.equal(await held.context.paneEnv(PANE), null);
  assert.equal(await held.context.paneClaudeStart?.(PANE), null);
  const info = asked("constructed", CALL_MS, "pane", "process-info", "--pane", PANE);
  assert.deepEqual(held.sent, [info, info]);
});

/** A run waiting on the background work `lines` show, whose Claude session herdr has named, with the pane's process start asked of the board's own reader. */
function onBackgroundWork(lines: readonly string[]) {
  const held = ownReaders();
  mkdirSync(join(held.context.transcripts, "project"), { recursive: true });
  writeFileSync(join(held.context.transcripts, "project", "sess.jsonl"), `${lines.join("\n")}\n`);
  held.context.claudeSessions.set("w1", "sess");
  return { held, entry: seated(held, { working: { waiting: true, reason: "the tests run" } as never }) };
}

/** A context whose pane readers are the board's own, over the seam given at construction, which is the one they keep. herdr names a process no host has, so `/proc` has nothing of it. */
function ownReaders(): Rig {
  const held = rig({ deps: { paneEnv: undefined, paneClaudeStart: undefined } });
  held.herdr.reply = () => JSON.stringify({ result: { process_info: { foreground_processes: [{ name: "claude", pid: 999_999_999 }] } } });
  return held;
}

const ownInfo = asked("constructed", CALL_MS, "pane", "process-info", "--pane", PANE);

test("HEY-697: background work the transcript shows as live asks when the pane's Claude started", async () => {
  const { held, entry } = onBackgroundWork(agentStarted);
  assert.equal(await transcriptBackground(held.context, entry), "live");
  assert.deepEqual(held.sent, [ownInfo]);
});

const noProcess: Reply = (commandArguments) => (commandArguments.includes("process-info") ? "{}" : OK);

test("HEY-697: telling a stalled command asks when the pane's Claude started, then types into the pane", async () => {
  const { held, entry } = onBackgroundWork(shellStarted);
  held.herdr.reply = noProcess;
  assert.equal(await tellStalledCommand(held.context, runUnitName(entry.ticket.key), { task: "b5005kl0z", text: "stood still" }), "told");
  const screen = called("agent", "read", PANE, "--source", "visible");
  assert.deepEqual(held.sent, [ownInfo, screen, screen, called("agent", "prompt", PANE, "stood still", {}), screen]);
});

/** A running run in `w9` that lost its environment, queued to be started again. */
function queuedForReseat() {
  const held = rig();
  const entry = seated(held, { workspace: "w9", pane: "w9:p1" });
  held.context.claudeSessions.set("w9", "sess");
  held.context.reseating.set(NAME, { key: entry.ticket.key, note: { at: 0, environment: "missing" } as never });
  return held;
}

test("HEY-697: a run started again with its environment is closed, opened, started and its dialogs settled", async () => {
  const held = queuedForReseat();
  listRun(held, "working");
  await reseatRuns(held.context);
  const { settings } = held.made;
  const environment = [`ATOMAUT_TICKET=${KEY}`, "ATOMAUT_TICKET_BRANCH=nbf-1", `ATOMAUT_TICKET_HOST=${HOST_FILE}`];
  const start = startedAgent(RESUME_PROMPT, "--resume", "sess", ...runFlags(ticketDirectory(settings, KEY)));
  assert.deepEqual(held.sent, [called("workspace", "close", "w9"), created(ticketFolder(settings, KEY), environment), start, called("workspace", "list")]);
});

const HOST_FILE = "/work/.agent-org/host.json";

/** The flags after the resumed session of the fixture's ticket run, whose folder of files is `directory`. */
const runFlags = (directory: string): string[] => ["--model", "sonnet", "--effort", "high", "--name", KEY, "--add-dir", directory,
  "--settings", JSON.stringify({ env: { ATOMAUT_HOST: HOST_FILE } }), "--dangerously-skip-permissions", "--disallowedTools", "AskUserQuestion"];

test("HEY-697: a run to be started again with no workspace on record is looked for in the listing", async () => {
  const held = queuedForReseat();
  seated(held, { workspace: undefined, pane: "w9:p1" });
  await reseatRuns(held.context);
  assert.deepEqual(held.sent, [called("workspace", "list"), called("agent", "read", "w9:p1", "--source", "visible"), called("agent", "prompt", "w9:p1", RESUME_PROMPT, { resent: true })]);
});
