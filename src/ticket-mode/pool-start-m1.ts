/**
 * Split out of `src/ticket-mode/pool-start.ts` so every part stays within 500 lines (max-lines burndown, module 36 declarations).,Moved: MAX_DIALOG_ANSWERS, SHELL_TRIES, SHELL_TRY_MS, START_DIALOGS, START_READ_MS, START_TIMEOUT_MS, answerOnce, answerStartDialog, checkRunEnv, dialogsBeingAnswered, ensureSession, failPublishStart, failWriterStart, isStartDialog, openCappedPane, paneShellNotReady, pathsIn, pretrust, readGrilled, readPathsOf, readRunner, refuseDoomedStart, refusedStart, retryShellStart, settleStart, squash, start, startAgent, startBoardRuns, startOnceShellReady, startPublish, startWriter, summariesOf, undoEarlyCompletion, withConflict, writeWriterFiles. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { type Entry } from "./queue/queue-entries-and-outcomes.ts";
import type { TicketWriterMode } from "./queue/writer-modes.ts";
import { recordPlannedAgainst } from "./queue/queue-ticket-text.ts";
import {
  earlyCompletionComment, recordCompletedByPerson, recordReopenFailure, recordReopened,
} from "./queue/queue-next-step.ts";
import { plannedAgainstIn, planFiles } from "./pool-ticket-text.ts";
import { runEnvOf } from "./run-env.ts";
import { TICKET_ENV } from "./worktree-command.ts";
import { withRunTmpMade } from "./run-isolation.ts";
import {
  log, messageOf, publishPlace, runChoice, runPlace, update, writerPlace,
} from "./pool-state.ts";
import {
  BRIEF_FILE, firstPrompt, PLANNING_DENY, PUBLISH_FILE, PUBLISHED_FILE, reviewPrompt, talkPrompt,
  workerFlags, WRITER_FILE, writerBriefText, writerPrompt, writerTools,
} from "./worker-files.ts";
import { type RunPlace } from "./pool-paths.ts";
import { agentTargetAsync } from "./pool-resume.ts";
import { closesOut, closesSettled, closeWorkspaceLater } from "./pool-close.ts";
import {
  agentStartArgs, closedNoteAsync, openPaneAsync, readAgentsAsync,
} from "../herdr-agents.ts";
import { defaultStartServer, herdrRefusal, herdrServiceOf } from "./pool-herdr.ts";
import { defaultServiceDeps } from "../install/service.ts";
import {
  markPublishRunning, markPublishStarting, publishFailed, publishStarts, recordPaths,
  recordPathsFailure,
} from "./queue/queue-transitions.ts";
import { READ_RETRY_MS, retryTime } from "./queue/start-reads.ts";
import { type Ticket, type TicketSource } from "./source.ts";
import { withinTime } from "../install/time-limit.ts";
import { refuseUnreadableHostFile } from "./host-file-check.ts";
import { basename, join } from "node:path";
import { readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { PLAN_FILE_BYTES } from "./pool-outcome.ts";
import { parsePaths } from "./overlap.ts";
import { stepPathsOf } from "./plan-step-sections.ts";
import { retryPublishOnce, retryWriterOnce } from "./pool-board-runs.ts";
import {
  markWriterRunning, markWriterStarting, recordWriterPin, writerFailed, writerOf, writerToStart,
} from "./queue.ts";
import { toolPinOf } from "./pool-pin.ts";
import { recordPublishPin } from "./queue/queue-pins.ts";
import { clearRunDir, writeBoardRunFiles } from "./pool-prepare.ts";
import { pickTeamOf } from "./pick-scope.ts";
import { type PoolContext } from "./pool-context.ts";
import { trackerWritingOf } from "../plugins/registry.ts";
import { checkRunBrief } from "./pool-check-runs.ts";
import { isCheckRun, VERIFIER_EFFORT, VERIFIER_MODEL } from "./after-merge/verify.ts";
import { capPane } from "./run-scope/cap-pane.ts";
import { waitKept, forgetBoardWaits, boardRunLabel } from "./host-pressure/pool-fit.ts";
import { PUBLISH_KEYS, roleRunKeys, writerRole } from "./host-pressure/run-keys.ts";
import { RUN_UNIT_ENV, runUnitName } from "./run-scope/scope.ts";
import { withoutKeys } from "../lib/without-keys.ts";

/** herdr waits on Claude's start; a slow one has been measured past 30 s (`wake.ts`'s start budget), so a start gets 90. */
const START_TIMEOUT_MS = 90_000;

/** How long a start waits for one of herdr's other calls (the pane, the listing, a close), in ms: the cut a synchronous call had, which holds no loop now (A11-282). */
const START_READ_MS = 30_000;

// A new pane's shell is not at its prompt for a moment, longer on a loaded host, and herdr refuses an agent start until it is (`agent_pane_busy`).
const SHELL_TRY_MS = 500;

const SHELL_TRIES = 30;

/**
 * THE TWO DIALOGS CLAUDE CODE RAISES ON A FOLDER IT HAS NOT SEEN, and the only screens the pool answers. `--dangerously-skip-permissions` does not
 * skip them (measured 2026-10-13): a new git worktree asks whether its folder is trusted, and one under a directory whose `CLAUDE.md` imports a
 * file above it (`@AGENTS.md`) asks whether to allow that import. The pool made the worktree and the person declared where worktrees go, so it
 * answers yes to these two, for its own worktree only, a bounded number of times. Any other screen is left for the person, as waiting, except a Claude Code safety prompt, which the pool answers No (`pool-decline.ts`).
 */
const START_DIALOGS: readonly Readonly<{ heading: string; ownFolder: boolean }>[] = [
  { heading: "Is this a project you created or one you trust?", ownFolder: true },
  { heading: "Allow external CLAUDE.md file imports?", ownFolder: false },
];

const MAX_DIALOG_ANSWERS = 4;

/** The runs whose start dialog is being answered, by pool. */
const dialogsBeingAnswered = new WeakMap<PoolContext, Set<string>>();

/**
 * The project summaries the tracker gives for `keys`, or undefined when it cannot say within `ctx.readMs`: the repositories then come from the ones the runs have, or the summaries the tickets were queued with, and the
 * failure is logged. A failed summary read never stops a start, as it is not a blocker, so a run is not held back by it (A11-116).
 */
export async function summariesOf(ctx: PoolContext, keys: readonly string[]): Promise<ReadonlyMap<string, string | null> | undefined> {
  const { source } = ctx;
  if (source.projectSummaries === undefined) return undefined;
  const ask = source.projectSummaries.bind(source);
  try {
    return await withinTime(ctx.readMs, "the tracker's read of the projects", ask(keys));
  } catch (err) {
    log(`the tracker could not say which projects the queued tickets are in: ${messageOf(err)}`);
    return undefined;
  }
}

/**
 * The run as its round starts on it, when its merge of the blocker's branch conflicted (A11-150): an asked round is given the conflict as its feedback, and a
 * round the board started keeps its own feedback, with the conflict line after it. An approval round keeps its brief as it is: `approvedRound` already has the
 * worker merge a conflicting base first, and the feedback it would take here would replace its instruction to mark the draft ready. PURE.
 */
export const withConflict = (entry: Entry, feedback: string): Entry => {
  if (entry.asked === true) return { ...entry, feedback };
  if (entry.feedback === undefined) return entry;
  return { ...entry, feedback: `${entry.feedback}\n${feedback}` };
};

/** Read one ticket's plan and record its paths and stamp, or why it could not be read. Never throws. */
export async function readPathsOf(ctx: PoolContext, ticket: Ticket): Promise<void> {
  const retryAt = ctx.now() + READ_RETRY_MS;
  try {
    const files = ctx.settings.plan === null ? [] : await withinTime(ctx.readMs, `the download of ${ticket.key}'s plan`, planFiles(ctx, ticket));
    const declared = pathsIn(files, ctx.settings.plan);
    // The plan's stamp is read with its paths, from the same download: it says which text of the ticket the plan was written against (A11-167).
    const stamp = plannedAgainstIn(files, ctx.settings.plan);
    update(ctx, (queue) => recordPlannedAgainst(recordPaths(queue, new Map([[ticket.key, declared.paths]]), new Map([[ticket.key, declared.stepPaths]])), new Map([[ticket.key, stamp]])));
  } catch (err) {
    const why = messageOf(err).split("\n")[0];
    update(ctx, (queue) => recordPathsFailure(queue, new Map([[ticket.key, why]]), retryAt));
    log(`${ticket.key}: its plan could not be read (${why}); the board asks again at ${retryTime(retryAt)}`);
  }
}

/**
 * What a ticket's plan files declare of the files its work touches: the repository-prefixed paths of their `## Paths` sections, each once, and the paths each step section lists, by step number
 * (A11-175, see `plan-step-sections.ts`). A file that is not a plan, or is too large, declares none. The first plan file to list a step's paths gives them.
 */
function pathsIn(files: readonly string[], plan: string | null): { paths: string[]; stepPaths: Record<string, string[]> } {
  const found = { paths: [] as string[], stepPaths: {} as Record<string, string[]> };
  if (plan === null) return found;
  const pattern = new RegExp(plan);
  for (const file of files) {
    if (!pattern.test(basename(file)) || statSync(file).size > PLAN_FILE_BYTES) continue;
    const text = readFileSync(file, "utf8");
    parsePaths(text).forEach((path) => { if (!found.paths.includes(path)) found.paths.push(path); });
    for (const [step, paths] of Object.entries(stepPathsOf(text))) found.stepPaths[step] ??= paths;
  }
  return found;
}

/** Start the publish run and the next new-ticket run of `ctx`, each when it is queued and fits the host (HEY-143); a new-ticket run is picked as at `at`. */
export async function startBoardRuns(ctx: PoolContext, at: number): Promise<void> {
  const { store } = ctx;
  forgetBoardWaits(ctx);
  if (!ctx.fillState.isStopping() && publishStarts(store.get()) && waitKept(ctx, boardRunLabel("publish"), { role: "publish", keys: PUBLISH_KEYS }) === null) await startPublish(ctx);
  const writer = ctx.fillState.isStopping() ? undefined : writerToStart(store.get(), at);
  if (writer === undefined) return;
  const role = writerRole(writer);
  if (waitKept(ctx, boardRunLabel(role, writer.id), { role, keys: roleRunKeys(role) }) === null) await startWriter(ctx);
}

/**
 * Open the workspace and start Claude in it. Returns the workspace and its pane, or throws with herdr's reason after closing anything it opened. `first` is the prompt Claude starts with when the run's own first
 * prompt is not the one: the resume prompt of a run started again where it was (A11-279).
 */
export async function start(ctx: PoolContext, entry: Entry, folder: string, dir: string, resume?: string, first?: string): Promise<{ workspace: string; pane: string }> {
  const runId = entry.batch ?? entry.ticket.key;
  // The worker's shell carries its ticket, its branch and the host file, which `ticket:worktree` reads. A batch's run has no one ticket, and makes no worktree.
  const env = withRunTmpMade(ctx, runEnvOf(ctx, entry), runId);
  const { model, effort } = runChoice(ctx, entry);
  const cause = entry.asked ? "asked" : entry.feedback !== undefined ? "feedback" : entry.decisions ? "decisions" : "approved";
  const prompt = first ?? (entry.talk ? talkPrompt(dir) : entry.review === undefined ? firstPrompt(dir) : reviewPrompt(dir, cause));
  return startAgent(ctx, { ...runPlace(ctx, entry), folder, dir, runId }, env, [prompt, ...workerFlags({ name: runId, model, effort, addDirs: [dir], resume, hostFile: ctx.hostFile })], runId);
}

/**
 * Ask the tracker to put back a ticket its own integration completed while the run's work was partial (A11-178), and record what it said. The integration completes a ticket on the merge of a pull request whose
 * body carries a closing word beside the ticket's key, whatever the rest of the body declares. The tracker moves such a ticket back and posts the comment ({@link earlyCompletionComment}) naming the merged pull
 * requests and what remains, and the run reads the tracker's state again on the next sweep, so its next step is queued like that of any partial run. A ticket a person completed is left alone, and the run reads
 * Completed. A refusal, a tracker that cannot undo a completion, and a completion it cannot attribute are recorded on the run, which the card flags, and the next sweep asks again. Never throws.
 * A run that has not finished reads no Completed from the tracker, so for it only the move back is recorded: a person's completion, or a failure, is the sweep's to find when the run finishes.
 */
export async function undoEarlyCompletion(ctx: PoolContext, entry: Entry): Promise<void> {
  const { source } = ctx;
  const key = entry.ticket.key;
  const undo = source.undoAutomaticCompletion?.bind(source);
  if (undo === undefined) {
    if (entry.phase === "finished") update(ctx, (queue) => recordReopenFailure(queue, key, "the tracker cannot put a ticket back"));
    return;
  }
  try {
    const { reopened, by, note } = await undo(key, earlyCompletionComment(entry));
    if (reopened !== null) log(`${key}: the tracker's integration completed it while its work was partial; moved it back to ${reopened.from}`);
    if (reopened !== null || by === "none") update(ctx, (queue) => recordReopened(queue, key));
    else if (entry.phase !== "finished") return;
    else if (by === "person") update(ctx, (queue) => recordCompletedByPerson(queue, key));
    else update(ctx, (queue) => recordReopenFailure(queue, key, note ?? "the tracker did not say why"));
  } catch (err) {
    if (entry.phase === "finished") update(ctx, (queue) => recordReopenFailure(queue, key, messageOf(err)));
    else log(`${key}: the tracker could not be asked whether its integration completed it: ${messageOf(err)}`);
  }
}

/**
 * Start the first queued new-ticket run: its brief (with its mode), its mark, which lets the run read the tracker and file the one ticket it creates (A11-135), and its settings, then its agent,
 * on the model and effort it was queued with (the writer's, when it has none of its own: a run queued before the choice was stamped). A run stopped
 * while it starts is closed, as a ticket run stopped while it starts is. A start that fails ends the run failed, saying why, and is queued again once (A11-494) when it was still starting: a run a person stopped or a
 * drain ended meanwhile has had its last word, and one whose agent is already open must not get a second.
 */
async function startWriter(ctx: PoolContext): Promise<void> {
  const { now, settings, store } = ctx;
  const queued = writerToStart(store.get(), now());
  const writer = settings.writer;
  if (queued === undefined) return;
  update(ctx, (queue) => recordWriterPin(markWriterStarting(queue, queued.id, now()), queued.id, toolPinOf(ctx)));
  try {
    const checkRun = isCheckRun(queued.mode);
    // A verifier run and a migration pass (A11-302) file no ticket, so they need no `tickets.writer`: they run on the verifier's model and effort, and may read the tracker and nothing else.
    if (writer === null && !checkRun) throw new Error("this machine names no tickets.writer");
    const { place, tail } = await writeWriterFiles(ctx, { queued, writer, checkRun });
    const { workspace, pane } = await startAgent(ctx, place, checkRun ? checkRunEnv(ctx) : {}, tail, checkRun ? "the After-merge check run" : "the new-ticket run");
    if (writerOf(store.get(), queued.id)?.phase !== "starting") {
      closeWorkspaceLater(ctx, workspace);
      return;
    }
    update(ctx, (queue) => markWriterRunning(queue, queued.id, workspace, pane));
    await settleStart(ctx, place);
  } catch (err) {
    failWriterStart(ctx, queued.id, err);
  }
}

async function writeWriterFiles(ctx: PoolContext, { queued, writer, checkRun }: { queued: NonNullable<ReturnType<typeof writerToStart>>; writer: PoolContext["settings"]["writer"]; checkRun: boolean }): Promise<{ place: ReturnType<typeof writerPlace>; tail: string[] }> {
  const model = checkRun ? VERIFIER_MODEL : queued.model ?? writer!.model; const effort = checkRun ? VERIFIER_EFFORT : queued.effort ?? writer!.effort;
  const place = writerPlace(ctx, queued);
  const writing = checkRun ? null : trackerWritingOf(ctx.settings.providers);
  // A Grill run's ticket is read as it is now: its brief is the grill of that text, and the run may file nothing (A11-134).
  const grilled = queued.ticket === undefined ? undefined : await readGrilled(ctx.source, queued.ticket);
  clearRunDir(ctx, place.folder, place.dir); const brief = checkRun ? checkRunBrief(ctx, queued, place.dir) : writerBriefText({ run: writer!.run, request: queued.request, mode: queued.mode as TicketWriterMode, placement: queued.placement, form: queued.form, clones: ctx.settings.clones,
    dir: place.dir, team: queued.team ?? null, pickTeam: pickTeamOf(ctx.settings.pick), writing: writing!, ...(grilled === undefined ? {} : { ticket: grilled }) });
  writeFileSync(join(place.dir, BRIEF_FILE), brief); writeFileSync(join(place.dir, WRITER_FILE), `${JSON.stringify({ mode: queued.mode, tools: grilled === undefined && writing !== null ? writerTools(writing) : [] })}\n`);
  writeBoardRunFiles(ctx, place, { deny: [...ctx.settings.deny, ...PLANNING_DENY], readDirs: Object.values(ctx.settings.clones), model, writer: writing });
  return { place, tail: [writerPrompt(place.dir, queued.mode), ...workerFlags({ name: `${checkRun ? queued.mode : "writer"}-${queued.id}`, model, effort, addDirs: [place.dir], hostFile: ctx.hostFile })] };
}

/** The variables a check run's shell carries: the host file of the board `ctx` belongs to, so `ticket:card` there reads this board's queue whatever the shell's profile names (HEY-15). PURE. */
const checkRunEnv = (ctx: PoolContext): Record<string, string> => (ctx.hostFile === undefined ? {} : { [TICKET_ENV.host]: ctx.hostFile });

/** The new-ticket run `id` of the pool `ctx` failed to start on `err`: it ends failed, saying why, and is queued again once when it was still starting (A11-494). */
function failWriterStart(ctx: PoolContext, id: string, err: unknown): void {
  const starting = writerOf(ctx.store.get(), id)?.phase === "starting";
  update(ctx, (queue) => writerFailed(queue, id, messageOf(err).split("\n")[0], ctx.now()));
  if (starting) retryWriterOnce(ctx, id, null);
}

/** The ticket a Grill run grills, as the tracker has it now. Throws when the tracker has no such ticket: the run fails, and says so (A11-134). */
async function readGrilled(source: Pick<TicketSource, "read">, key: string): Promise<Ticket> {
  const found = await source.read(key);
  if (found === null) throw new Error(`${key} is not in the tracker`);
  return found;
}

/**
 * Start the queued publish run: its brief, its mark for the hook naming the connectors only it may call, and its settings file, then its agent, on the publish model and effort. The brief, the
 * connectors and the agent are the enabled publisher plugin's (A11-161); the run's instruction is the host file's, which the reader validated. A start that fails ends it failed, saying why (started again once while it
 * was still starting, A11-494),
 * and its runs stay as they were.
 */
async function startPublish(ctx: PoolContext): Promise<void> {
  const { now, publisher, settings, store } = ctx;
  const queued = store.get().publish;
  if (queued === undefined) return;
  update(ctx, (queue) => recordPublishPin(markPublishStarting(queue, now()), toolPinOf(ctx)));
  try {
    if (publisher === undefined || settings.publish === null) throw new Error("this machine names no tickets.publish");
    const place = publishPlace(ctx, queued);
    const { model, effort } = publisher.agent();
    clearRunDir(ctx, place.folder, place.dir);
    rmSync(join(place.dir, PUBLISHED_FILE), { force: true });
    writeFileSync(join(place.dir, BRIEF_FILE), publisher.briefText({ dir: place.dir, prs: queued.prs, run: settings.publish.run }));
    writeFileSync(join(place.dir, PUBLISH_FILE), `${JSON.stringify({ connectors: publisher.connectors() })}\n`);
    writeBoardRunFiles(ctx, place, { deny: settings.deny, readDirs: [], model });
    const tail = [firstPrompt(place.dir), ...workerFlags({ name: `publish-${queued.id}`, model, effort, addDirs: [place.dir], hostFile: ctx.hostFile })];
    const { workspace, pane } = await startAgent(ctx, place, {}, tail, "the publish run");
    update(ctx, (queue) => markPublishRunning(queue, workspace, pane));
    await settleStart(ctx, place);
  } catch (err) {
    failPublishStart(ctx, err);
  }
}

/**
 * Open a workspace named `place.name` in `place.folder`, with `env` in its shell, and start Claude in it with `tail` after the command. Returns
 * the workspace and its pane, or throws with herdr's reason, naming `what`, after closing anything it opened. The folder and `place.dir`, the one `--add-dir` names, must be
 * trusted in Claude Code's config first ({@link pretrust}): when they are not, it throws before opening anything.
 */
async function startAgent(ctx: PoolContext, place: RunPlace & Readonly<{ runId?: string }>, env: Record<string, string>, tail: readonly string[], what: string): Promise<{ workspace: string; pane: string }> {
  const { session, startedHere } = ctx;
  refuseDoomedStart(ctx, place, what);
  // A run queued again at once opens its workspace after the close of the one it replaces, as when that close held the loop (A11-282).
  if (closesOut(ctx)) await closesSettled(ctx);
  const run = readRunner(ctx);
  const opened = await openCappedPane(ctx, place, { env, label: what });
  try {
    await startOnceShellReady(ctx, agentStartArgs(place.name, "claude", opened.pane, [...tail], session));
  } catch (err) {
    // A start can outlast its timeout and still succeed: ask the listing before calling it a failure.
    const listed = (await readAgentsAsync(run, session))?.find((agent) => agent.label === place.name);
    if (listed === undefined || listed.status === "unknown") {
      // herdr's failure is the cause, so the one rule classes the crash by it (A11-436): a herdr that never answered is transient, and the board starts the run again by itself.
      throw new Error(`herdr could not start Claude for ${what} (${herdrRefusal(err)})${await closedNoteAsync(run, opened.workspace, session)}`, { cause: err });
    }
  }
  startedHere.add(place.name);
  ctx.envLost.delete(place.name);
  return { workspace: opened.workspace, pane: opened.pane };
}

/**
 * Open the workspace of `place` in the pool `ctx`, with the env of `shell` in its shell, and put the shell in its run's scope before anything starts in it (HEY-141). The unit is named after `place.runId`, or after the
 * workspace for a run of the board's own, and its `label` is what the log calls the run. THROWS with herdr's reason when no pane opens.
 */
async function openCappedPane(ctx: PoolContext, place: RunPlace & Readonly<{ runId?: string }>, shell: Readonly<{ env: Record<string, string>; label: string }>): Promise<{ pane: string; workspace: string }> {
  const { env, label } = shell;
  const unit = runUnitName(place.runId ?? place.name);
  const paneEnv = ctx.deps.runScopes === undefined ? env : { ...env, [RUN_UNIT_ENV]: unit };
  const opened = await openPaneAsync(readRunner(ctx), place.name, paneEnv, place.folder, { ...ctx.session, tmpBase: ctx.runTmpBase });
  if ("refusal" in opened) throw new Error(opened.refusal, { cause: opened.cause });
  await capPane(ctx, { label, unit, pane: opened.pane });
  return opened;
}

/** Run herdr's `agent start` for `args`, trying again while herdr says the pane's shell is not ready, and throw whatever else it refuses with. */
async function startOnceShellReady(ctx: PoolContext, args: string[]): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await ctx.herdrAsync(args, START_TIMEOUT_MS);
      return;
    } catch (err) {
      await retryShellStart(ctx, err, attempt);
    }
  }
}

async function retryShellStart(ctx: PoolContext, err: unknown, attempt: number): Promise<void> {
  if (!paneShellNotReady(err) || attempt >= SHELL_TRIES) throw err;
  await ctx.wait(SHELL_TRY_MS);
}

/** Did herdr refuse because the pane's shell is not ready yet? PURE. */
export function paneShellNotReady(err: unknown): boolean {
  const stderr = (err as { stderr?: unknown } | null)?.stderr;
  return (typeof stderr === "string" || Buffer.isBuffer(stderr)) && String(stderr).includes('"agent_pane_busy"');
}

/** Throws, before any workspace of `place` opens in the pool `ctx`, for a start of `what` that could only fail later: a host file that cannot be read (HEY-258), or folders Claude Code does not trust. */
function refuseDoomedStart(ctx: PoolContext, place: RunPlace, what: string): void {
  refuseUnreadableHostFile(ctx, what);
  pretrust(ctx, place, what);
}

/**
 * Make sure Claude Code's config trusts the run's folders (A11-468, A11-511): since 2.1.326 `--add-dir` asks about a directory with no record, even with permissions bypassed, and nobody answers
 * an unattended run. The board's roots are re-asserted and the config read back (`ensureTrusted`). When the folders are still not trusted, or the config cannot be written, this is said and
 * thrown before any workspace is opened: Claude is never launched into a dialog nobody will answer, and the run fails to start like any refused start.
 */
function pretrust(ctx: PoolContext, place: RunPlace, what: string): void {
  try {
    ctx.trustDirs([place.folder, place.dir]);
  } catch (err) {
    log(`${what}: ${refusedStart(err)}`);
    throw new Error(refusedStart(err), { cause: err });
  }
}

/** What a start refused for a failed pre-trust says, with `err`, the failure. PURE. */
const refusedStart = (err: unknown): string => `Claude was not started: ${messageOf(err)} (A11-511)`;

/**
 * Just after a start, answer the start dialogs as they appear, rather than one per tick: a few short waits, then the tick takes over. The pane is the one just opened, which herdr lists under the run's label: a pane
 * the entry held before this start is not it.
 */
export async function settleStart(ctx: PoolContext, started: RunPlace): Promise<void> {
  const { session, startedHere, wait } = ctx;
  const place = withoutKeys(started, "pane");
  for (let attempt = 0; attempt < 6; attempt += 1) {
    await wait(1500);
    const status = (await readAgentsAsync(readRunner(ctx), session))?.find((agent) => agent.label === place.name)?.status;
    if (status === "working" || status === "idle" || status === "done") {
      startedHere.delete(place.name);
      return;
    }
    await answerStartDialog(ctx, place);
  }
}

/** herdr's async runner for the calls a start and its settling make besides `agent start`. */
const readRunner = (ctx: PoolContext) => (args: string[]): Promise<string> => ctx.herdrCall(args, START_READ_MS);

/** Answer a start dialog on this run's pane, if one is showing and the run has answers left. True when it answered. The agent is reached by its pane, never its name (A11-279). */
export async function answerStartDialog(ctx: PoolContext, place: RunPlace): Promise<boolean> {
  const { name } = place;
  const answering = dialogsBeingAnswered.get(ctx) ?? new Set<string>();
  dialogsBeingAnswered.set(ctx, answering);
  // One answer at a time for a run: the settling after a start and the watch can both reach its dialog, and the pane is read and the keys sent without holding the loop (A11-282).
  if (answering.has(name)) return false;
  answering.add(name);
  try {
    return await answerOnce(ctx, place);
  } finally {
    answering.delete(name);
  }
}

async function answerOnce(ctx: PoolContext, place: RunPlace): Promise<boolean> {
  const { answered, herdrCall, settings, startedHere } = ctx;
  const { name, folder } = place;
  if (!startedHere.has(name)) return false;
  const count = answered.get(name) ?? 0;
  if (count >= MAX_DIALOG_ANSWERS) return false;
  let screen: string;
  let target: string;
  try {
    target = await agentTargetAsync(ctx, place);
    screen = await herdrCall(["--session", settings.herdrSession, "agent", "read", target, "--source", "visible"], START_READ_MS);
  } catch {
    return false;
  }
  if (!isStartDialog(screen, folder)) return false;
  // The pane was read without holding the loop (A11-282), so the settling after a start and the watch can both have read this dialog: only the one that still finds the count it started from answers.
  if ((answered.get(name) ?? 0) !== count) return false;
  answered.set(name, count + 1);
  try {
    await herdrCall(["--session", settings.herdrSession, "agent", "send-keys", target, "down", "enter"], START_READ_MS);
  } catch (err) {
    answered.set(name, count);
    throw err;
  }
  return true;
}

/** Is the pane showing one of {@link START_DIALOGS} for `worktree`? A trust dialog must name the worktree, which a pane may wrap across lines. PURE. */
export function isStartDialog(screen: string, worktree: string): boolean {
  return START_DIALOGS.some(({ heading, ownFolder }) => screen.includes(heading) && (!ownFolder || squash(screen).includes(squash(worktree))));
}

const squash = (text: string): string => text.replace(/\s+/g, "");

/** The publish run of the pool `ctx` failed to start on `err`: it ends failed, saying why, and is started again once when it was still starting (A11-494). */
function failPublishStart(ctx: PoolContext, err: unknown): void {
  const starting = ctx.store.get().publish?.phase === "starting";
  update(ctx, (queue) => publishFailed(queue, messageOf(err).split("\n")[0], ctx.now()));
  if (starting) retryPublishOnce(ctx);
}

/**
 * The session's herdr server answers, starting it when it does not. herdr has a service of its own (A11-169), and when it is registered the unit is started, so the server is never the instance's child
 * and survives every restart of it. Only a machine with no herdr service (a hand-run `ticket:serve`) spawns the server itself.
 */
export async function ensureSession(ctx: PoolContext): Promise<void> {
  const { deps, herdrProbe, session, settings, wait } = ctx;
  // The listing is asked without holding the loop (A11-282): an instance checks the session at every start, and a herdr that is slow to answer held the board thread for each of up to twenty tries.
  // It is asked directly, not through the board's client (A11-436): twenty tries while a server starts would open herdr's breaker, which would then refuse the try that finds it up.
  const run = (args: string[]): Promise<string> => herdrProbe(args, START_READ_MS);
  if (await readAgentsAsync(run, session) !== null) return;
  const service = deps.herdrService ?? (deps.startServer === undefined ? herdrServiceOf(defaultServiceDeps()) : undefined);
  if (service?.registered()) service.start();
  else (deps.startServer ?? defaultStartServer)(settings.herdrSession);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await wait(250);
    if (await readAgentsAsync(run, session) !== null) return;
  }
  throw new Error(`herdr's ${settings.herdrSession} session did not start; start it with: herdr --session ${settings.herdrSession} server`);
}
