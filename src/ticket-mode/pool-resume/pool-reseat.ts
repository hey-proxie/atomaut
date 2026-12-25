// @ts-check
import { readAgentsAsync } from "../../agents/herdr-agents.ts";
import { closeWorkspaceLater } from "../pool/pool-close.ts";
import { type PoolContext } from "../pool/pool-context.ts";
import { type RunPlace } from "../pool/pool-paths.ts";
import { talkSession } from "../pool-prepare/pool-prepare.ts";
import { resumePrompt, resumeRun } from "./pool-resume.ts";
import { settleResumed } from "./restart-reading.ts";
import { recordWake } from "./restart-wake.ts";
import { end } from "../pool-settle/pool-settle.ts";
import { retryClosedRun } from "./pool-crash-retry.ts";
import { crashed, log, messageOf, runMembers, runPlace, updateEach } from "../pool/pool-state.ts";
import { settleStart, start } from "../pool-start/pool-start.ts";
import { replace, type Entry, type Queue, type ResumeNote } from "../queue/queue-entries-and-outcomes.ts";
import { HERDR_CALL_MS } from "../pool/pool-herdr.ts";
import { attemptAsync } from "../../lib/attempt.ts";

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
 * @param ctx the pool whose queued runs are started again
 */
export function reseatRuns(ctx: PoolContext): Promise<void> | null {
  return ctx.reseating.size === 0 ? null : startAgainOneByOne(ctx);
}

async function startAgainOneByOne(ctx: PoolContext): Promise<void> {
  for (const [name, { key, note }] of [...ctx.reseating]) {
    ctx.reseating.delete(name);
    await reseatQueued(ctx, key, note);
  }
}

async function reseatQueued(ctx: PoolContext, key: string, note: ResumeNote): Promise<void> {
  const entry = ctx.store.get().entries.find((e) => e.ticket.key === key);
  if (entry !== undefined && entry.phase === "running") await reseatRun(ctx, entry, note);
  settleResumed(ctx, key);
}

/**
 * Start a run again with its environment: close its workspace, start Claude in a new one with `--resume` and the resume prompt, and record the new workspace and pane with the note "environment restored". A run with no
 * session to resume, whose folders Claude Code's config does not trust ({@link trustRefusal}), or whose workspace herdr will not close, is not killed: it is sent the resume prompt where it is, and its card says its environment is missing. A start that fails after the close ends the run `crashed`,
 * with the board's retry scheduled as a failed first start has it: on the transient schedule, or once for any other failure. The run is never started a second time beside the first, and a run a person
 * stopped while it started stays stopped, its stop not overwritten and not retried.
 * herdr restores a pane's folder and Claude session but not its environment, and a Claude already running never sees variables typed into the pane's shell, so the run is started again rather than given the variables. The conversation, the worktree and the plan stay where they were.
 * The workspace listing is asked without holding the loop, so a run stopped meanwhile is checked again before it is started.
 * @param ctx the pool the run belongs to
 * @param entry the run to start again
 * @param note the resume note the run's pane gets
 */
async function reseatRun(ctx: PoolContext, entry: Entry, note: ResumeNote): Promise<void> {
  const who = entry.batch ?? entry.ticket.key;
  const place = runPlace(ctx, entry);
  const session = sessionOf(ctx, entry);
  const workspace = await workspaceOf(ctx, entry, place);
  if (!stillRunning(ctx, entry)) return;
  const kept = session === undefined ? "it has no Claude session to resume" : trustRefusal(ctx, place);
  if (kept !== null) return keepMissing(ctx, entry, { who, place, note, why: kept });
  if (workspace === undefined) return keepMissing(ctx, entry, { who, place, note, why: "herdr lists no workspace for it" });
  await closeAndStart(ctx, entry, { who, place, note, workspace, session });
}

type RestartRun = { who: string; place: RunPlace; note: ResumeNote; workspace: string; session: string | undefined };

function stillRunning(ctx: PoolContext, entry: Entry): boolean {
  return ctx.store.get().entries.find((e) => e.ticket.key === entry.ticket.key)?.phase === "running";
}

function keepMissing(ctx: PoolContext, entry: Entry, { who, place, note, why }: { who: string; place: RunPlace; note: ResumeNote; why: string }): Promise<void> {
  log(`${who} keeps the pane that lost its environment: ${why}`);
  return resumeRun(ctx, entry, { place, note: { ...note, environment: "missing" } });
}

async function closeAndStart(ctx: PoolContext, entry: Entry, run: RestartRun): Promise<void> {
  const closed = await attemptAsync(() => ctx.herdrCall(["--session", ctx.settings.herdrSession, "workspace", "close", run.workspace], HERDR_CALL_MS));
  if (!closed.ok) return keepMissing(ctx, entry, { who: run.who, place: run.place, note: run.note, why: `herdr would not close its workspace ${run.workspace} (${messageOf(closed.error).split("\n")[0]})` });
  const first = resumePrompt(entry, run.note);
  const started = await attemptAsync(() => start(ctx, entry, { folder: run.place.folder, dir: run.place.dir, resume: run.session, first }));
  if (!started.ok) {
    log(`${run.who}: its workspace ${run.workspace} was closed, but Claude could not be started again in it (${messageOf(started.error).split("\n")[0]})`);
    return crashReseated(ctx, entry, started.error);
  }
  await finishRestart(ctx, entry, { run, started: started.value, first });
}

async function finishRestart(ctx: PoolContext, entry: Entry, { run, started, first }: { run: RestartRun; started: { workspace: string; pane: string }; first: string }): Promise<void> {
  if (!stillRunning(ctx, entry)) return void closeWorkspaceLater(ctx, started.workspace);
  recordWake(ctx, entry, { note: run.note, prompt: first });
  updateEach(ctx, runMembers(ctx, entry), recordRestored(started.workspace, started.pane, { ...run.note, environment: "restored" }));
  log(`${run.who} was started again in ${started.workspace} with its environment, resuming session ${run.session}, at ${new Date(ctx.now()).toISOString().slice(11, 16)}Z`);
  ctx.answered.delete(run.place.name);
  await settleReseated(ctx, entry, run.who);
}

/**
 * Answer the start dialogs of the run `entry` (`who` in the log), just started again with `ctx`'s pool: dialogs that cannot be read are logged, and the watch takes the run over.
 * @param ctx the pool the run was started again with
 * @param entry the run just started again
 * @param who the run's name in the log
 */
async function settleReseated(ctx: PoolContext, entry: Entry, who: string): Promise<void> {
  const settled = await attemptAsync(() => settleStart(ctx, runPlace(ctx, entry)));
  if (!settled.ok) log(`${who}: it was started again, but its start dialogs could not be read (${messageOf(settled.error).split("\n")[0]})`);
}

/**
 * The run of `entry`, whose workspace the board closed to start it again (`ctx`'s pool), could not be started on `err`: it ends `crashed`, and its workspace is closed, so the board's retry opens the only one.
 * A run a person stopped meanwhile keeps its stop, and is not retried.
 * @param ctx the pool the run belongs to
 * @param entry the run that could not be started
 * @param err the error the start failed with
 */
function crashReseated(ctx: PoolContext, entry: Entry, err: unknown): void {
  const stoppedMeanwhile = ctx.store.get().entries.find((e) => e.ticket.key === entry.ticket.key)?.phase !== "running";
  if (stoppedMeanwhile) return;
  const members = runMembers(ctx, entry).map((member) => member.ticket.key);
  end(ctx, entry, crashed(err));
  retryClosedRun(ctx, members, err);
}

/**
 * Why Claude Code's config does not trust the `place`'s folders, checked before the run's workspace is closed: a start that would refuse after the close would end a live run, which
 * is kept where it is instead, and the sentence says why. Null when they are trusted; `ctx` gives the check.
 * @param ctx the pool whose trust check is run
 * @param place the run's folders
 */
function trustRefusal(ctx: PoolContext, place: RunPlace): string | null {
  try {
    ctx.trustDirs([place.folder, place.dir]);
    return null;
  } catch (err) {
    return `Claude Code's config does not trust its folders, so it is not started again (${messageOf(err).split("\n")[0]})`;
  }
}

/**
 * The Claude session to resume: the one herdr last reported for the run's workspace (a restored session has a new id), else the run's recorded one, else the newest of its folder. Undefined when there is none.
 * @param ctx the pool that has the sessions herdr reported
 * @param entry the run whose session is wanted
 */
function sessionOf(ctx: PoolContext, entry: Entry): string | undefined {
  const live = entry.workspace === undefined ? undefined : ctx.claudeSessions.get(entry.workspace);
  return live ?? talkSession(ctx, entry);
}

/**
 * The workspace to close: the one the run's record holds, else the one herdr lists under its label.
 * @param ctx the pool whose herdr is asked for the listing
 * @param entry the run whose workspace is wanted
 * @param place the run's place, whose name labels it in herdr
 */
async function workspaceOf(ctx: PoolContext, entry: Entry, place: RunPlace): Promise<string | undefined> {
  return entry.workspace ?? (await readAgentsAsync((args) => ctx.herdrCall(args, HERDR_CALL_MS), ctx.session))?.find((agent) => agent.label === place.name)?.workspace;
}
