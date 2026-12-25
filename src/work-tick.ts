#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: work-tick -- one tick of the org: ask work-gate, hand the orders to wake. Runs on a timer.
import { spawnSync } from "node:child_process";
import type { SpawnSyncReturns } from "node:child_process";
import type { PaneDialogOrder, PhaseRecord, RunOutcome, WakeCommandOptions } from "./work-tick.types.ts";
import { pathToFileURL, fileURLToPath } from "node:url";
import { existsSync, realpathSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { tellBlocked, BLOCKED_TOLD_FILE } from "./agents/worker-state.ts";
import { stateEntryPath } from "./host/host-config.ts";
import { defaultRun, promptOrQueue, STANCE, EXIT as PROMPT_EXIT } from "./sessions/prompt-session.ts";
import { PANE_DIALOG_RAISED_FILE, raisePaneDialogs, readRaised, writeRaised } from "./sessions/pane-dialog.ts";
import { completionPath, writeCompletion } from "./lib/tick-completion.ts";
import { toolVersionLine } from "./lib/tool-version.ts";
import { clearOwnMarker, killedTickOrders, phaseMarker, readKilledTick, tickMarkerPath, writeStartMarker, isTickOrderDelivered } from "./ticks/work-tick-health.ts";
import { readHandoffs, handoffQueuePath, ledgerPathFrom, tearDownReviewers } from "./wake/seat-reset.ts";
import { CENSUS_ENV, GATE_SPANS_ENV, installSpawnCensus, readCensus } from "./lib/spawn-census.ts";
import { herdrAgentName, readAgents } from "./agents/herdr-agents.ts";
import { tearDownSpares, recoverNow } from "./wake/ci-class-and-spares.ts";
import { startAbsentSeats, checkChairmanPath } from "./wake/release-line-and-seats.ts";
import { paneReader } from "./wake/exit-and-limits.ts";
import { EXIT, githubStatusWallMs, nextAfterGate, wholeOrderLines } from "./work-tick/gate-outcome.ts";
import type { GateOutcome } from "./work-tick/gate-outcome.types.ts";
import { createMeter, MS_PER_SECOND } from "./work-tick/tick-meter.ts";
import type { Run, TickHands, TickRun } from "./work-tick/tick-run.types.ts";
import { recordCost, reportIfSlow, tickCostPath } from "./work-tick/tick-cost-line.ts";
import { writeHeartbeat } from "./work-tick/completion-heartbeat.ts";
import { refreshSnapshotOrSay } from "./work-tick/snapshot-refresh.ts";
import { whatGhSaid } from "./work-tick/tick-error-text.ts";
import type { Memory } from "./sessions/pane-dialog.types.ts";
export { TICK_COST_FILE } from "./ticks/work-tick-health.ts";
export { childrenCpuMs } from "./lib/spawn-census.ts";
export { EXIT, GATE, afterGate, githubStatusWallMs, wholeOrderLines } from "./work-tick/gate-outcome.ts";
export { createMeter } from "./work-tick/tick-meter.ts";
export type { Run, TickHands, TickRun } from "./work-tick/tick-run.types.ts";
export { appendTickCost, gateSpansOf, TICK_COST_BYTES, tickCostPath } from "./work-tick/tick-cost-line.ts";
export { parsePrestartSteps, readUnitFacts } from "./work-tick/unit-facts.ts";
export type { PrestartStep } from "./work-tick/unit-facts.types.ts";
export { createTickRecordRow, TICK_RECORD_ROW_LABELS } from "./work-tick/tick-record-io.ts";
export { HEARTBEAT_ACTIONS_NAME, HEARTBEAT_COMMENT_ID, HEARTBEAT_COMMENT_MARKER, heartbeatCommentBody, writeHeartbeat } from "./work-tick/completion-heartbeat.ts";
export { TICK_SCOPES_ENTRY, TICK_SCOPES_ENV, refreshSnapshotOrSay } from "./work-tick/snapshot-refresh.ts";
export type { HandedEnvironment } from "./work-tick/snapshot-refresh.types.ts";
export { DUE_INDEX_ENTRY, DUE_TICK_ENTRY, eventsForTick } from "./work-tick/tick-events.ts";


const CRASH_PRELOAD = ["--import", new URL("./lib/crash-exit.ts", import.meta.url).href];

/**
 * THE GATE'S WALL BUDGET, in ms (a11ign/agent-org#1080). The gate was spawned with no deadline, so one slow read spent the unit's whole `TimeoutStartSec`
 * and the tick yielded nothing: no `GATE` line, no orders, and no way to say which read it was in. Measured wall was 77-193 s over the ticks that read it;
 * five minutes is well above that and well under the unit's 600 s.
 */
export const GATE_BUDGET_MS = 300_000;
/**
 * What the unit's `TimeoutStartSec` still leaves beside the gate's budget: the steps before the gate (seats, the chairman's path, the snapshot) and the
 * wake after it, which has no bound of its own. The test that pins it reads `TimeoutStartSec` from `host/work-tick.service.in`.
 */
export const WAKE_ROOM_MS = 240_000;

/** The sender a pane-dialog order is attributed to: the tick is not a session, and an order with no sender is also recorded as an unidentified caller's. */
const PANE_DIALOG_SENDER = "work-tick";

/**
 * The gate's exit code is read here, not through a shell pipe: a pipe keeps only the last status, and a gate that could not ask writes nothing, so a pipe would read a refused read as a quiet org.
 * The tick is two gh calls and no model call, so it can run as often as the rate limit allows.
 * The version line comes first, because a journal read must name the version that made each decision.
 * The seats, the chairman's path and the snapshot run before the gate, so a seat nobody started is not hidden by a quiet exit; the chairman's path writes its red to the queue the gate delivers from.
 * A gate killed at its budget is ETIMEDOUT, not a gate that could not run, because the two read differently in the journal and at the next step; only the whole order lines it printed are handed on, so `wake` never reads half an order.
 * A stale spans file a killed tick of the same pid left is removed before the gate runs.
 */
function main() {
  refuseUnknownTickFlags();
  const passthrough = process.argv.slice(2);
  const ledgerPath = ledgerPathFrom(passthrough);
  tickFrom(startRun(ledgerPath, passthrough), ledgerPath);
}

/**
 * The tick after its census and environment are set: every program it asks for is asked through `run.hands`, so a test drives it in its own process.
 * @param run the tick's run
 * @param ledgerPath the wake ledger's path
 */
export function tickFrom(run: TickRun, ledgerPath: string): never {
  beginTickHealth(run);
  const gate = gateAfterStartSteps(run);
  Object.assign(run, { gateKilled: gate.overBudget });
  const wake = deliverAfterGate(run, gate, ledgerPath);
  Object.assign(run, { wakes: wake.wakes });
  return finish(wake.exit, run);
}

function refuseUnknownTickFlags(): void {
  refuseUnknownFlags(["--ledger", "--roster"], {
    entry: import.meta.url, command: "node packages/agent-org/src/work-tick.ts",
  });
}

function gateAfterStartSteps(run: TickRun): GateOutcome {
  const { meter } = run;
  const { hands } = run;
  console.log(meter.phase("version", hands.versionLine));
  for (const line of meter.phase("seats", hands.seats)) process.stderr.write(`${line}\n`);
  for (const line of meter.phase("chairmanPath", hands.chairmanPath)) process.stderr.write(`${line}\n`);
  process.stderr.write(`${meter.phase("snapshot", hands.snapshot)}\n`);
  return gatePhase(run);
}

function gatePhase(run: TickRun): GateOutcome {
  rmSync(run.gateSpansPath, { force: true });
  const gate = run.meter.phase("gate", () => run.hands.gate(run.gateSpansPath));
  const isOverBudget = (gate.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT";
  if (!isOverBudget && gate.error) refuseUngatedRun(gate.error, run);
  relayGateStderr(gate, run.meter);
  const handed = isOverBudget ? wholeOrderLines(gate.stdout ?? "") : undefined;
  if (isOverBudget) process.stderr.write(`${gateBudgetLine(run.censusPath, handed?.length ?? 0)}\n`);
  return { overBudget: isOverBudget, handed, gateStatus: gate.status, gateStdout: gate.stdout };
}

function spawnGate(gateSpansPath: string): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, [...CRASH_PRELOAD, here("./work-gate.ts")], { encoding: "utf8", timeout: GATE_BUDGET_MS, killSignal: "SIGTERM", env: { ...process.env, [GATE_SPANS_ENV]: gateSpansPath } });
}

function here(name: string): string {
  return fileURLToPath(new URL(name, import.meta.url));
}

function refuseUngatedRun(error: Error, run: TickRun): never {
  process.stderr.write(`CANNOT ASK: could not run work-gate (${error.message}).\n`);
  finish(EXIT.CANNOT_ASK, run);
}

export function relayGateStderr(gate: SpawnSyncReturns<string>, meter: Run["meter"]): void {
  if (gate.stderr) process.stderr.write(gate.stderr);
  const statusWallMs = githubStatusWallMs(gate.stderr);
  if (statusWallMs !== undefined) meter.note("github-status", statusWallMs);
}

function deliverAfterGate(run: TickRun, gate: GateOutcome, ledgerPath: string): RunOutcome {
  tidyRosterPhase(run, ledgerPath);
  const queued = run.meter.phase("queue", () => queuedOrderCount(handoffQueuePath(ledgerPath)));
  const next = nextAfterGate(gate, queued);
  if (next.why && !gate.overBudget) process.stderr.write(`${next.why}\n`);
  if (!next.deliver) finish(next.exit ?? EXIT.CANNOT_ASK, run);
  return runWake(run, gate);
}

function tidyRosterPhase({ meter, hands }: TickRun, ledgerPath: string): void {
  const roster = meter.phase("roster", hands.agents);
  if (roster !== null) hands.tidy(roster, ledgerPath, meter);
}

function runWake(run: TickRun, gate: GateOutcome): RunOutcome {
  const wake = run.meter.phase("wake", () => run.hands.wake(run.wakeCommand, wakeInput(gate)));
  if (wake.error) refuseUnrunWake(wake.error, run);
  echoWake(wake);
  const wakes = wokenCount(wake.stdout);
  if (wake.status === EXIT.CRASH) process.stderr.write("wake CRASHED (its stack is above): the orders the gate found were NOT delivered.\n");
  return { exit: wake.status ?? EXIT.CANNOT_ASK, wakes };
}

function wakeInput(gate: GateOutcome): string {
  return gate.handed === undefined ? gate.gateStdout : gate.handed.map((line) => `${line}\n`).join("");
}

function refuseUnrunWake(error: Error, run: TickRun): never {
  process.stderr.write(`CANNOT ASK: could not run wake (${error.message}). The gate found work and it was NOT delivered.\n`);
  finish(EXIT.CANNOT_ASK, run);
}

function echoWake(wake: SpawnSyncReturns<string>): void {
  if (wake.stdout) process.stdout.write(wake.stdout);
  if (wake.stderr) process.stderr.write(wake.stderr);
}

// eslint-disable-next-line unicorn/prefer-default-parameters -- a wake that printed nothing is read as null, and a default parameter only replaces undefined, so the ?? stays
export function wokenCount(stdout: string | null): number {
  return (stdout ?? "").split("\n").filter((line) => line.startsWith("WOKE ")).length;
}

/**
 * The three tear-downs and the blocked-session report, each one a phase. BEFORE the quiet exit, deliberately, all four: each is an event that
 * produces no order, so a quiet gate is the tick on which it most needs doing. A blocked session is reported from here and not from wake, because afterGate returns deliver false on a quiet gate and wake then never runs. A blocked worker is told once per stall, and recovery queues its resume, because a resume is an authored handoff and the queue is what makes a quiet gate deliver. The pane dialogs are read last, so a session this tick ended is not read.
 * @param roster the agents on the roster this tick read
 * @param ledgerPath the wake ledger's path
 * @param meter the tick's meter, which times each phase
 */
export function tidyRoster(roster: NonNullable<ReturnType<typeof readAgents>>, ledgerPath: string, meter: Run["meter"]) {
  reportBlockedSessions(roster);
  meter.phase("tearDownSpares", () => tearDownSpares(roster, ledgerPath));
  meter.phase("tearDownReviewers", () => tearDownReviewers(roster, ledgerPath));
  meter.phase("recover", () => recoverNow(roster, ledgerPath));
  meter.phase("paneDialogs", () => raiseDialogsNow(roster, ledgerPath));
}

function reportBlockedSessions(roster: NonNullable<ReturnType<typeof readAgents>>): void {
  const told = tellBlocked({ roster, path: stateEntryPath(BLOCKED_TOLD_FILE),
    send: (label, text) => {
      defaultRun(["--session", "org", "agent", "prompt", herdrAgentName(label), text]);
    },
    report: (line) => process.stderr.write(`${line}\n`) });
  if (told.sent.length > 0) process.stderr.write(`BLOCKED ${told.sent.join(", ")} -- told to declare \`worker:state blocked <row> <reason>\` or decide and record why (once per stall).\n`);
  if (told.untold.length > 0) sayUntoldBlocked(told.untold);
}

function sayUntoldBlocked(blocked: string[]): void {
  process.stderr.write(`BLOCKED ${blocked.join(", ")} -- stopped on a question nobody is going to `
    + "answer. A blocked session is NOT wakeable, so it takes no further cause until a human clears "
    + "it: read its pane (`herdr --session org agent read <name>`) and answer, or restart it.\n");
}

/**
 * #463: EVERY LIVE SESSION'S PANE IS READ FOR A MENU OR DIALOG, and the first tick that sees one orders its owner (`dialogOwner`), once per dialog text. `DECISION` because an
 * incident is the order a deep queue must still accept (`deepQueueRefusal`) and a lead seat must not hold as an FYI. An order that was not accepted is not remembered, so the next
 * tick asks again; the memory is written after, and a memory that cannot be written is said and the tick goes on (a repeat order is a nuisance, a stopped tick is not).
 * @param roster the agents on the roster this tick read
 * @param ledgerPath the wake ledger's path
 */
function raiseDialogsNow(roster: NonNullable<ReturnType<typeof readAgents>>, ledgerPath: string) {
  const path = stateEntryPath(PANE_DIALOG_RAISED_FILE);
  const memory = readRaised(path);
  const queue = handoffQueuePath(ledgerPath);
  const raising = raisePaneDialogs({ roster, memory, report: sayLine, read: paneReader(defaultRun),
    order: (owner, text) => isPaneDialogOrdered({ owner, text, roster, queue }) });
  rememberRaised(path, memory, raising.raised);
  for (const { label, owner, dialog } of raising.sent) sayLine(`PANE DIALOG ${label} -- raised to ${owner}: ${dialog.question} [${dialog.choices.join(" | ")}]`);
  if (raising.refused.length > 0) sayLine(`PANE DIALOG ${raising.refused.join(", ")} -- the order was not accepted; tried again next tick.`);
}

function isPaneDialogOrdered({ owner, text, roster, queue }: PaneDialogOrder): boolean {
  const code = promptOrQueue({ run: defaultRun, label: owner, text, agents: roster, path: queue, stance: STANCE.DECISION, sender: PANE_DIALOG_SENDER });
  return code === PROMPT_EXIT.OK || code === PROMPT_EXIT.QUEUED;
}

function rememberRaised(path: string, memory: Memory, raised: Memory): void {
  try {
    writeRaised(path, memory, raised);
  } catch (error) {
    sayLine(`PANE DIALOG memory could not be written at ${path} (${whatGhSaid(error)}); a dialog raised this tick is raised again next tick.`);
  }
}

function sayLine(line: string): void {
  process.stderr.write(`${line}\n`);
}

/**
 * THE ONE WAY OUT OF `main()`, so that REACHING IT is what the completion record means (#3040). A tick that decided an exit -- quiet, orders with nowhere
 * to go, a refused read -- COMPLETED, and the organisation waiting is not the gate crashing, so every one of those is recorded. A tick that threw
 * never gets here (the preload exits it with `CRASH`), and a tick ending with `CRASH` because a child crashed is not recorded either.
 *
 * A record that cannot be written is said on stderr and does not change the exit: the watcher then reads a stale record and says so, which is the
 * outcome that counts, and a tick that did its work must not be turned into a failure by the file that reports on it. The cost line follows the
 * same two rules, and is written SECOND: the record is what an incident reads, the cost is what a person does.
 *
 * @param code the exit code the tick ends with
 * @param run the tick's run
 * @returns nothing: the process exits here
 */
function finish(code: number, run: TickRun): never {
  if (code !== EXIT.CRASH) completeTick(code, run);
  return run.hands.exit(code);
}

function completeTick(code: number, run: Run): void {
  const at = Date.now();
  recordCompletion(at, code, run);
  reportIfSlow(recordCost(code, run), run);
}

function recordCompletion(at: number, code: number, run: Run): void {
  try {
    writeCompletion(run.recordPath, { at, exit: code });
    writeHeartbeat(at);
  } catch (error) {
    process.stderr.write(`COMPLETION NOT RECORDED at ${run.recordPath}: ${String((error as any)?.message ?? error)}. incident:gate-crash will read this tick as not having completed.\n`);
  }
}

/**
 * The journal line for a gate that ran out of its budget (#1080): the read it was in and how many had finished, from this tick's census, and what the
 * tick did with what the gate printed. The census's gate reads are the ones with no `phase`: the tick's own spawns in a phase are the snapshot's, the
 * seats' and the gate's own spawn, which is written only when the kill returns. A synchronous read killed mid-call writes no census line at all, so
 * when none is on record the line says so rather than naming a read it cannot see.
 *
 * @param censusPath this tick's census file
 * @param handed how many whole orders were kept for `wake`
 */
export function gateBudgetLine(censusPath: string, handed: number): string {
  const reads = gateReadsOrSay(censusPath);
  const outcome = handed > 0 ? `${handed} whole order(s) handed on to wake` : "no whole order printed, so CANNOT ASK and nothing was woken";
  return `GATE OUT OF BUDGET after ${GATE_BUDGET_MS / 1000} s: ${reads}. ${outcome}.`;
}

function gateReadsOrSay(censusPath: string): string {
  try {
    return existsSync(censusPath) ? gateReadsOf(censusPath) : "no census file";
  } catch (error) {
    return `census unreadable (${(error as Error).message})`;
  }
}

function gateReadsOf(censusPath: string): string {
  const gateReads = readCensus(censusPath).filter((record) => (record as PhaseRecord).phase === undefined);
  const inFlight = gateReads.filter((record) => record.ms === null);
  const finished = gateReads.length - inFlight.length;
  const named = inFlight.length === 0 ? "no unfinished read on record (a synchronous read killed mid-call writes none)"
    : `in ${inFlight.map((record) => record.line).join("; ")}`;
  return `${named}, ${finished} reads finished`;
}

/**
 * AT THE START: read what a killed predecessor left, then leave a marker of our own, in that order. The marker is cleared by `exit`, which runs when
 * the process ends BY ITSELF, whatever the code, a crash included, and does not run when a signal ends it: a marker still standing is exactly a tick
 * that was killed. The report goes out here, before the gate, because a gate that is the slow part must not delay the news that it was.
 * @param run this tick's run
 */
function beginTickHealth(run: TickRun) {
  try {
    markTickStart(run);
  } catch (error) {
    process.stderr.write(`TICK HEALTH NOT RECORDED at ${run.markerPath}: ${String((error as any)?.message ?? error)}. A killed tick will not be reported.\n`);
  }
}

function markTickStart(run: TickRun): void {
  const killed = readKilledTick(run.markerPath);
  writeStartMarker(run.markerPath, run.start);
  run.hands.atExit(() => clearOwnMarker(run.markerPath, process.pid));
  isTickOrderDelivered(killedTickOrders(killed, { foundAt: Date.now(), costPath: run.costPath }), { ...run.wakeCommand, spawn: wakeSpawn(run.hands) });
}

/** `hands.wake` in the shape `deliverTickOrders` starts `wake` with, so the report of a killed tick goes the way the orders do. */
function wakeSpawn({ wake }: TickHands): typeof spawnSync {
  return ((node: string, commandArguments: string[], options: WakeCommandOptions) => wake({ node, args: commandArguments }, options.input)) as unknown as typeof spawnSync;
}

/**
 * THE CENSUS STARTS HERE, before the first spawn, and reaches every process the tick starts two ways: this process is patched in place (it runs the
 * tear-downs itself), and `NODE_OPTIONS` preloads the patch into every `node` below it, the gate and the `node` the gate starts included. One file
 * per tick process, so a tick run by hand beside the timer's cannot read the other's commands.
 * The marker keeps this start for the whole run, so every phase boundary rewrites the same start with the phase begun.
 * The gate spans file is handed to the gate alone, never put in this process's environment.
 * @param ledgerPath the path of the wake ledger
 * @param passthrough the tick's own arguments, which `wake` is handed too
 * @returns the tick's run
 */
function startRun(ledgerPath: string, passthrough: string[]): TickRun {
  const censusPath = censusPathBeside(ledgerPath);
  const preload = `--import=${new URL("./lib/spawn-census.ts", import.meta.url).href}`;
  process.env[CENSUS_ENV] = censusPath;
  process.env.NODE_OPTIONS = [process.env.NODE_OPTIONS, preload].filter(Boolean).join(" ");
  installSpawnCensus(censusPath);
  return newRun(ledgerPath, [...CRASH_PRELOAD, here("./wake.ts"), ...passthrough], PROCESS_HANDS);
}

function censusPathBeside(ledgerPath: string): string {
  return join(dirname(ledgerPath), `tick-census.${process.pid}.jsonl`);
}

/**
 * A run's paths, meter and start, with nothing about this process changed.
 * @param ledgerPath the path of the wake ledger
 * @param wakeArguments the arguments that run `wake` as a child, after `node`
 * @param hands what the tick asks of the outside
 */
export function newRun(ledgerPath: string, wakeArguments: string[], hands: TickHands): TickRun {
  const censusPath = censusPathBeside(ledgerPath);
  const gateSpansPath = join(dirname(ledgerPath), `tick-gate-spans.${process.pid}.jsonl`);
  const markerPath = tickMarkerPath(ledgerPath);
  const start = { at: Math.round(Date.now() - process.uptime() * MS_PER_SECOND), pid: process.pid };
  return { recordPath: completionPath(ledgerPath), costPath: tickCostPath(ledgerPath), censusPath, gateSpansPath, markerPath, start,
    wakeCommand: { node: process.execPath, args: wakeArguments }, meter: createMeter({ begun: phaseMarker(markerPath, start) }), wakes: 0, gateKilled: false, hands };
}

/**
 * How many authored orders are waiting -- `0`, WITH A DIAGNOSTIC, when the queue cannot be read.
 *
 * THIS IS ASKED BEFORE THE GATE'S OWN ORDERS ARE DELIVERED, so a corrupt queue must not take the tick
 * down with it: `readHandoffs` throws on a malformed line (deliberately -- a skipped order is the defect
 * that queue exists to remove), and letting that throw here would stop real work over a bad line in a
 * file that has nothing to do with it. `wake` reads the same queue a moment later and reports the same
 * failure with the same throw, where it costs only the orders it is about.
 *
 * @param path @returns {number}
 */
function queuedOrderCount(path: string): number {
  try {
    return readHandoffs(path).length;
  } catch (error) {
    process.stderr.write(`QUEUE UNREADABLE at ${path} `
      + `(${String((error as any)?.message ?? error).split("\n", 1)[0].slice(0, 120)}). Any authored `
      + "order in it is NOT being counted; a quiet gate will not deliver it until this file is fixed.\n");
    return 0;
  }
}

/** The real hands of a tick: its programs, its roster and the way it ends. Exported for a test that answers the gate and keeps the rest. */
export const PROCESS_HANDS: TickHands = {
  versionLine: toolVersionLine,
  seats: () => startAbsentSeats(),
  chairmanPath: () => checkChairmanPath(),
  snapshot: () => refreshSnapshotOrSay(),
  gate: spawnGate,
  agents: () => readAgents(),
  tidy: tidyRoster,
  wake: (command, input) => spawnSync(command.node, command.args, { encoding: "utf8", input }),
  atExit: (act) => {
    process.on("exit", act);
  },
  exit: (code) => process.exit(code),
};

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
