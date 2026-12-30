/**
 * A new-ticket, check or publish run whose pane herdr restored bare (HEY-514): `claude --resume` with none of the `--env` or flags of its start. It is started again with them, resuming its session, the first time it sits with no
 * outcome. Its record, its folder and its time limit stay. What the board read is kept in memory, so a board that starts reads each run once more.
 */
// @ts-check

import { access } from "node:fs/promises";
import { join } from "node:path";

import { attempt, attemptAsync } from "../../../lib/attempt.ts";
import { present } from "../../../lib/present.ts";
import { NO_SESSION_BUS, SESSION_BUS_ENV } from "../../../lib/processes/session-bus.ts";
import { readSafetyPrompt } from "../../pane-screen/safety-prompt.ts";
import { isBoardStopping } from "../../pool/board-stop.ts";
import { closeWorkspaceLater } from "../../pool/pool-close.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { HERDR_CALL_MS } from "../../pool/pool-herdr.ts";
import type { RunPlace } from "../../pool/pool-paths.types.ts";
import { log, messageOf } from "../../pool/pool-state.ts";
import { findFolderSession } from "../../pool/pool-transcripts.ts";
import { readScreen } from "../../pool-resume/agent-pane.ts";
import { readPaneEnvironment } from "../../pool-resume/lost-environment.ts";
import { boardRunRestartsRead } from "../../pool-resume/resume-menu.ts";
import { STARTED_AGAIN_PROMPT } from "../../pool-resume/resume-prompt.ts";
import { startAgent } from "../../pool-start/agent-pane-start.ts";
import { settleStart } from "../../pool-start/start-dialogs.ts";
import type { BoardRunLaunch } from "../../pool-start/writer-and-publish-starts.types.ts";
import { refuseUnreadableHostFile } from "../../run-environment/host-file-check.ts";
import { RUN_UNIT_ENV } from "../../run-scope/scope.ts";
import { OUTCOME_FILE } from "../../worker-files/worker-files.ts";
import { isStoppedWorking } from "../run-state.ts";
import { wasWaitingBeforeRestart, watchNewPane } from "./board-run-menu.ts";
import type { AdoptedStart, BareRun, LookAt, NewStart, PaneNote } from "./board-run-reseat.types.ts";

/** How long a run just started again is not ended for having no outcome, unless it is seen working first. */
const SETTLE_MS = 2 * 60_000;

const notes = new WeakMap<PoolContext, Map<string, PaneNote>>();

/** Until when each run just started again is settling, by run name. */
const settling = new WeakMap<PoolContext, Map<string, number>>();

/** The runs being started again now: between the close and the start herdr has no workspace for them, which no other look may judge. */
const starting = new WeakMap<PoolContext, Set<string>>();

const mapOf = <T>(maps: WeakMap<PoolContext, Map<string, T>>, context: PoolContext): Map<string, T> => {
  const held = maps.get(context) ?? new Map<string, T>();
  maps.set(context, held);
  return held;
};

const startingOf = (context: PoolContext): Set<string> => {
  const held = starting.get(context) ?? new Set<string>();
  starting.set(context, held);
  return held;
};

/** Whether the look `seen` of the pool `context` leaves its run alone: the run is being started again, or the look is a quick one and the run's start has not settled. */
export function isLeftToItsStart(context: PoolContext, seen: LookAt): boolean {
  if (startingOf(context).has(seen.name)) return true;
  return seen.quick && context.startedHere.has(seen.name);
}

/** Whether the run `name` of the pool `context`, `seen` with this status, was started again so lately that having no outcome says nothing yet. Seen working, it has settled. */
export function isSettling(context: PoolContext, name: string, seen: string): boolean {
  if (seen === "working") mapOf(settling, context).delete(name);
  return context.now() < (mapOf(settling, context).get(name) ?? 0);
}

/**
 * Start the run again when its pane is bare and it sits with no outcome, and answer whether that ends this look. A working run, one on another dialog and one the board cannot start again are left to the rest of the watch.
 * Only a pass reads a pane.
 * @param context the pool
 * @param run the run as this look read it
 */
export async function holdOnBarePane(context: PoolContext, run: BareRun): Promise<boolean> {
  if (run.quick) return false;
  const isBare = await isPaneBare(context, run) && !await hasOutcome(run.place);
  if (!run.isUnderWay()) return true;
  if (!isBare) return false;
  if (run.seen === "working") return noteBareAtWork(context, run.place.name);
  if (isAskingNow(context, run)) return false;
  if (!await isSitting(context, run)) return !run.isUnderWay();
  return isBoardStopping() || startAgain(context, run);
}

async function hasOutcome({ dir }: RunPlace): Promise<boolean> {
  const found = await attemptAsync(() => access(join(dir, OUTCOME_FILE)));
  return found.ok;
}

/** Whether the pane of the run at `place` in `workspace` is bare. The pool `context` reads its environment once for each restart, and again on the next pass when it cannot be read. */
async function isPaneBare(context: PoolContext, { place, workspace }: BareRun): Promise<boolean> {
  const restart = boardRunRestartsRead(context);
  const note = mapOf(notes, context).get(place.name);
  if (note?.restart === restart && note.workspace === workspace) return !note.done;
  const held = await readPaneEnvironment(context, place);
  if (held === null) return false;
  const isBare = held[SESSION_BUS_ENV] !== NO_SESSION_BUS && held[RUN_UNIT_ENV] === undefined;
  mapOf(notes, context).set(place.name, { restart, workspace, done: !isBare, seenAtWork: false });
  return isBare;
}

/** The pool `context` notes that the bare run `name` is at work, and says it in the log the first time. */
function noteBareAtWork(context: PoolContext, name: string): false {
  const note = present(mapOf(notes, context).get(name), "the note of the bare pane just read");
  if (note.seenAtWork) return false;
  log(`${name} is working but its pane was restored without its environment and flags; it is started again when it first stops with no outcome`);
  mapOf(notes, context).set(name, { ...note, seenAtWork: true });
  return false;
}

/** Whether the `run` has just asked its person a question: one that stops to ask, seen at work in its bare pane by the pool `context`, and stopped. The watch records its wait first, and it is started again on a later pass. */
function isAskingNow(context: PoolContext, run: BareRun): boolean {
  if (!run.stopsToAsk || run.waiting || !isStoppedWorking(run.seen)) return false;
  return mapOf(notes, context).get(run.place.name)?.seenAtWork === true;
}

/** Whether the `run` sits where the pool `context` can start it again: at its prompt, or on the resume menu. */
async function isSitting(context: PoolContext, run: BareRun): Promise<boolean> {
  if (isStoppedWorking(run.seen)) return true;
  const screen = await readScreen(context, run.place);
  return screen !== null && readSafetyPrompt(screen)?.kind === "resume-menu" && run.isUnderWay();
}

async function startAgain(context: PoolContext, run: BareRun): Promise<boolean> {
  markDone(context, run.place.name, run.workspace);
  const checked = checkedStart(context, run);
  if (typeof checked === "string") return keep(run.place.name, checked);
  startingOf(context).add(run.place.name);
  return releasing(context, run.place.name, closeAndStart(context, run, checked));
}

/** Waits for the `work` that starts the run `name` again, then lets the other looks of the pool `context` judge it. */
async function releasing(context: PoolContext, name: string, work: Promise<boolean>): Promise<boolean> {
  try {
    return await work;
  } finally {
    startingOf(context).delete(name);
  }
}

/** The pool `context` marks the run `name` in `workspace` as dealt with: a run started again, or kept, is not read again until the next restart. */
function markDone(context: PoolContext, name: string, workspace: string | undefined): void {
  mapOf(notes, context).set(name, { restart: boardRunRestartsRead(context), workspace, done: true, seenAtWork: false });
}

/** What the `run` is started again with by the pool `context`, or why it cannot be: everything a start could refuse is asked before anything is closed. */
function checkedStart(context: PoolContext, run: BareRun): NewStart | string {
  const { workspace, place } = run;
  if (workspace === undefined) return "it has no workspace on record";
  const session = context.claudeSessions.get(workspace) ?? (run.ownsFolder ? findFolderSession(context.transcripts, place.folder) : null);
  if (session === null) return "it has no Claude session to resume";
  const launch = attempt(() => allowedLaunch(context, run));
  return launch.ok ? { workspace, session, launch: launch.value } : firstLine(launch.error);
}

/** The launch of the `run`, once the pool `context` has its host file and its folders' trust. Throws when it may not be started. */
function allowedLaunch(context: PoolContext, run: BareRun): BoardRunLaunch {
  const launch = run.launch();
  refuseUnreadableHostFile(context, launch.what);
  context.trustDirs([run.place.folder, run.place.dir]);
  return launch;
}

const firstLine = (error: unknown): string => messageOf(error).split("\n", 1)[0];

function keep(name: string, why: string): false {
  log(`${name} keeps its pane, restored without its environment and flags: ${why}`);
  return false;
}

async function closeAndStart(context: PoolContext, run: BareRun, checked: NewStart): Promise<boolean> {
  const takeBack = run.beforeClose();
  const closed = await attemptAsync(() => context.herdrCall(["--session", context.session.session, "workspace", "close", checked.workspace], HERDR_CALL_MS));
  if (!closed.ok) {
    takeBack();
    return keep(run.place.name, `herdr would not close its workspace ${checked.workspace} (${firstLine(closed.error)})`);
  }
  if (run.isUnderWay() && !isBoardStopping()) await openAgain(context, run, checked);
  return true;
}

async function openAgain(context: PoolContext, run: BareRun, checked: NewStart): Promise<void> {
  const { session, launch } = checked;
  const isWaiting = run.waiting || wasWaitingBeforeRestart(context, run.place.name);
  const tail = [...(isWaiting ? [] : [STARTED_AGAIN_PROMPT]), ...launch.flags(session)];
  const started = await attemptAsync(() => startAgent(context, run.place, { env: launch.env, tail, what: launch.what }));
  if (started.ok) return adopt(context, run, { ...checked, opened: started.value });
  if (run.isUnderWay()) run.fail(`its pane was restored without its environment, and Claude could not be started again: ${firstLine(started.error)}`);
}

/** The record of `run` takes the pane just `opened` in place of `workspace`, resuming `session`, unless it was stopped meanwhile, and the pool `context` answers that pane's start dialogs. */
async function adopt(context: PoolContext, run: BareRun, { workspace, session, opened }: AdoptedStart): Promise<void> {
  const { place } = run;
  if (!run.isUnderWay()) return closeWorkspaceLater(context, opened.workspace);
  run.record(opened);
  noteStarted(context, place.name, opened.workspace);
  log(`${place.name} was started again in ${opened.workspace}, not ${workspace}, with its environment and flags, resuming session ${session}`);
  const settled = await attemptAsync(() => settleStart(context, place));
  if (!settled.ok) log(`${place.name}: it was started again, but its start dialogs could not be read (${firstLine(settled.error)})`);
}

/** What the pool `context` kept of the old pane of the run `name` is dropped, and the new one in `workspace` is given time to settle. */
function noteStarted(context: PoolContext, name: string, workspace: string): void {
  markDone(context, name, workspace);
  mapOf(settling, context).set(name, context.now() + SETTLE_MS);
  watchNewPane(context, name);
  context.answered.delete(name);
  context.misses.delete(name);
}
