// @ts-check
import { readAgentsAsync } from "../../agents/herdr-agents.ts";
import { closeWorkspaceLater } from "../pool/pool-close.ts";
import { talkSession } from "../pool-prepare/pool-prepare.ts";
import { resumeRun } from "./pool-resume.ts";
import { resumePrompt } from "./resume-prompt.ts";
import { settleResumed } from "./restart-reading.ts";
import { recordWake } from "./restart-wake.ts";
import { end } from "../pool-settle/pool-settle.ts";
import { retryClosedRun } from "./pool-crash-retry.ts";
import { crashed, log, messageOf, runMembers, runPlace, updateEach } from "../pool/pool-state.ts";
import { settleStart, start } from "../pool-start/pool-start.ts";
import { replace } from "../queue/queue-entries-and-outcomes.ts";
import type { Entry, Queue, ResumeNote } from "../queue/queue-entries-and-outcomes.ts";
import { HERDR_CALL_MS } from "../pool/pool-herdr.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import type { FinishRestartGiven, KeepMissingGiven, RestartRun } from "./pool-reseat.types.ts";

/**
 * Record the board's resume of a run, from the pane it is now in. PURE.
 * @param workspace the workspace the run is now in
 * @param pane the pane the run is now in
 * @param note the resume note the run records
 */
const recordRestored = (workspace: string, pane: string, note: ResumeNote) => (queue: Queue, key: string): Queue =>
  replace(queue, key, ({ idleSince: _idle, idleBackground: _busy, ...entry }) => ({ ...entry, workspace, pane, resume: note }));

/**
 * Start again every run the watch queued because its pane lost the environment the board set at start ({@link resumeOrReseat}), one after the other: the starts are slow, and each is a herdr workspace of its own.
 * A run that has since ended or been stopped is not started. Null when no run is queued, so a pass with nothing to restart gives up no turn of the event loop (a caller awaits only a promise).
 * @param context the pool whose queued runs are started again
 */
export function reseatRuns(context: PoolContext): Promise<void> | null {
  return context.reseating.size === 0 ? null : startAgainOneByOne(context);
}

async function startAgainOneByOne(context: PoolContext): Promise<void> {
  // eslint-disable-next-line unicorn/no-useless-spread -- the loop deletes each entry it reads, so it must iterate a copy of the map
  for (const [name, { key, note }] of [...context.reseating]) {
    context.reseating.delete(name);
    await reseatQueued(context, key, note);
  }
}

async function reseatQueued(context: PoolContext, key: string, note: ResumeNote): Promise<void> {
  const entry = context.store.get().entries.find((error) => error.ticket.key === key);
  if (entry !== undefined && entry.phase === "running") await reseatRun(context, entry, note);
  settleResumed(context, key);
}

/**
 * Start a run again with its environment: close its workspace, start Claude in a new one with `--resume` and the resume prompt, and record the new workspace and pane with the note "environment restored". A run with no
 * session to resume, whose folders Claude Code's config does not trust ({@link trustRefusal}), or whose workspace herdr will not close, is not killed: it is sent the resume prompt where it is, and its card says its environment is missing. A start that fails after the close ends the run `crashed`,
 * with the board's retry scheduled as a failed first start has it: on the transient schedule, or once for any other failure. The run is never started a second time beside the first, and a run a person
 * stopped while it started stays stopped, its stop not overwritten and not retried.
 * herdr restores a pane's folder and Claude session but not its environment, and a Claude already running never sees variables typed into the pane's shell, so the run is started again rather than given the variables. The conversation, the worktree and the plan stay where they were.
 * The workspace listing is asked without holding the loop, so a run stopped meanwhile is checked again before it is started.
 * @param context the pool the run belongs to
 * @param entry the run to start again
 * @param note the resume note the run's pane gets
 */
async function reseatRun(context: PoolContext, entry: Entry, note: ResumeNote): Promise<void> {
  const who = entry.batch ?? entry.ticket.key;
  const place = runPlace(context, entry);
  const session = sessionOf(context, entry);
  const workspace = await workspaceOf(context, entry, place);
  if (!isStillRunning(context, entry)) return;
  const kept = session === undefined ? "it has no Claude session to resume" : trustRefusal(context, place);
  if (kept !== null) return keepMissing(context, entry, { who, place, note, why: kept });
  if (workspace === undefined) return keepMissing(context, entry, { who, place, note, why: "herdr lists no workspace for it" });
  await closeAndStart(context, entry, { who, place, note, workspace, session });
}

function isStillRunning(context: PoolContext, entry: Entry): boolean {
  return context.store.get().entries.find((error) => error.ticket.key === entry.ticket.key)?.phase === "running";
}

function keepMissing(context: PoolContext, entry: Entry, { who, place, note, why }: KeepMissingGiven): Promise<void> {
  log(`${who} keeps the pane that lost its environment: ${why}`);
  return resumeRun(context, entry, { place, note: { ...note, environment: "missing" } });
}

async function closeAndStart(context: PoolContext, entry: Entry, run: RestartRun): Promise<void> {
  const isClosed = await attemptAsync(() => context.herdrCall(["--session", context.settings.herdrSession, "workspace", "close", run.workspace], HERDR_CALL_MS));
  if (!isClosed.ok) return keepMissing(context, entry, { who: run.who, place: run.place, note: run.note, why: `herdr would not close its workspace ${run.workspace} (${messageOf(isClosed.error).split("\n", 1)[0]})` });
  const first = resumePrompt(entry, run.note);
  const started = await attemptAsync(() => start(context, entry, { folder: run.place.folder, dir: run.place.dir, resume: run.session, first }));
  if (!started.ok) {
    log(`${run.who}: its workspace ${run.workspace} was closed, but Claude could not be started again in it (${messageOf(started.error).split("\n", 1)[0]})`);
    return crashReseated(context, entry, started.error);
  }
  await finishRestart(context, entry, { run, started: started.value, first });
}

async function finishRestart(context: PoolContext, entry: Entry, { run, started, first }: FinishRestartGiven): Promise<void> {
  if (!isStillRunning(context, entry)) return void closeWorkspaceLater(context, started.workspace);
  recordWake(context, entry, { note: run.note, prompt: first });
  updateEach(context, runMembers(context, entry), recordRestored(started.workspace, started.pane, { ...run.note, environment: "restored" }));
  log(`${run.who} was started again in ${started.workspace} with its environment, resuming session ${run.session}, at ${new Date(context.now()).toISOString().slice(11, 16)}Z`);
  context.answered.delete(run.place.name);
  await settleReseated(context, entry, run.who);
}

/**
 * Answer the start dialogs of the run `entry` (`who` in the log), just started again with `context`'s pool: dialogs that cannot be read are logged, and the watch takes the run over.
 * @param context the pool the run was started again with
 * @param entry the run just started again
 * @param who the run's name in the log
 */
async function settleReseated(context: PoolContext, entry: Entry, who: string): Promise<void> {
  const settled = await attemptAsync(() => settleStart(context, runPlace(context, entry)));
  if (!settled.ok) log(`${who}: it was started again, but its start dialogs could not be read (${messageOf(settled.error).split("\n", 1)[0]})`);
}

/**
 * The run of `entry`, whose workspace the board closed to start it again (`context`'s pool), could not be started on `error`: it ends `crashed`, and its workspace is closed, so the board's retry opens the only one.
 * A run a person stopped meanwhile keeps its stop, and is not retried.
 * @param context the pool the run belongs to
 * @param entry the run that could not be started
 * @param error the error the start failed with
 */
function crashReseated(context: PoolContext, entry: Entry, error: unknown): void {
  const isStoppedMeanwhile = context.store.get().entries.find((error) => error.ticket.key === entry.ticket.key)?.phase !== "running";
  if (isStoppedMeanwhile) return;
  const members = runMembers(context, entry).map((member) => member.ticket.key);
  end(context, entry, crashed(error));
  retryClosedRun(context, members, error);
}

/**
 * Why Claude Code's config does not trust the `place`'s folders, checked before the run's workspace is closed: a start that would refuse after the close would end a live run, which
 * is kept where it is instead, and the sentence says why. Null when they are trusted; `context` gives the check.
 * @param context the pool whose trust check is run
 * @param place the run's folders
 */
function trustRefusal(context: PoolContext, place: RunPlace): string | null {
  try {
    context.trustDirs([place.folder, place.dir]);
    return null;
  } catch (error) {
    return `Claude Code's config does not trust its folders, so it is not started again (${messageOf(error).split("\n", 1)[0]})`;
  }
}

/**
 * The Claude session to resume: the one herdr last reported for the run's workspace (a restored session has a new id), else the run's recorded one, else the newest of its folder. Undefined when there is none.
 * @param context the pool that has the sessions herdr reported
 * @param entry the run whose session is wanted
 */
function sessionOf(context: PoolContext, entry: Entry): string | undefined {
  const live = entry.workspace === undefined ? undefined : context.claudeSessions.get(entry.workspace);
  return live ?? talkSession(context, entry);
}

/**
 * The workspace to close: the one the run's record holds, else the one herdr lists under its label.
 * @param context the pool whose herdr is asked for the listing
 * @param entry the run whose workspace is wanted
 * @param place the run's place, whose name labels it in herdr
 */
async function workspaceOf(context: PoolContext, entry: Entry, place: RunPlace): Promise<string | undefined> {
  if (entry.workspace !== undefined) return entry.workspace;
  const agents = await readAgentsAsync({ run: (arguments_) => context.herdrCall(arguments_, HERDR_CALL_MS), ...context.session });
  return agents?.find((agent) => agent.label === place.name)?.workspace;
}
