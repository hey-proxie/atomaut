// @ts-check

/** How a run is ended and held: the end of a run and what its end starts, the refusal of an outcome, and the restore of a ticket the board moved. */
import { readEach } from "./pool-reads.ts";
import { clearMove } from "../queue/queue-entries-and-outcomes.ts";
import type { Entry, Outcome, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { forgetRun, log, messageOf, runMembers, runPlace, update, updateEach } from "../pool/pool-state.ts";
import { finish, park, recordPullFiles, unpark } from "../queue/queue-transitions.ts";
import type { RefusedOutcome } from "./pool-outcome-send-back.ts";
import { sendBackBeforeParking } from "./pool-outcome-send-back.ts";
import { recordOutcomeBlocks, recordOutcomeHeads } from "../queue/queue-pull-heads.ts";
import { closeWorkspaceLater } from "../pool/pool-close.ts";
import { CONCLUDED, HANDED_BACK, RESULT_KINDS, pullsOf } from "../board-view/view-types-and-filters.ts";
import { isParked } from "../board-view/pull-status-and-notes.ts";
import { HERDR_CALL_MS, herdrRefusal } from "../pool/pool-herdr.ts";
import { reroute } from "../queue/queue-reroute.ts";
import { readFeedbackOf } from "../pull-reading/read-feedback.ts";
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { StateMove } from "../../plugins/contracts/tracker-records.types.ts";
import { headCommitsOf, blockedPullsOf, pullFilesOf } from "./pull-reads.ts";
import { roundEndsAt, recordedRound, reportedUnread, appendOutcomes } from "./round-records.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { RoundEnd } from "../outcomes/round-end.types.ts";

/**
 * Runs `work` while the run holds its place in `attaching`, so a tick that sees the same outcome file meanwhile does not start it twice. Does nothing when the run is held already.
 * @param ctx the pool the run is on
 * @param entry the run whose place in `attaching` is held
 * @param work the work to run while the run is held
 */
export async function whileHolding(ctx: PoolContext, entry: Entry, work: () => Promise<void>): Promise<void> {
  const { attaching } = ctx;
  const { name } = runPlace(ctx, entry);
  if (attaching.has(name)) return;
  attaching.add(name);
  await workWhileHeld(attaching, name, work);
}

async function workWhileHeld(attaching: Set<string>, name: string, work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } finally {
    attaching.delete(name);
  }
}

/**
 * An outcome the board cannot end `entry`'s run on, the board's words in `refused`, read by the pool in `ctx`: sent back to its live worker once, and on the run's second refused outcome (or a send-back that cannot
 * be made) the run ends `needs-human` with the refusal's words, as it always did (A11-489). The `refused` mark of a kind `parseOutcome` refused is not recorded.
 */
export function refuseOnce(ctx: PoolContext, entry: Entry, refused: RefusedOutcome): void {
  void sendBackBeforeParking(ctx, entry, { ...refused, park: (current) => end(ctx, current, { kind: "needs-human", reason: refused.refusal }) }).catch(settleFailed(entry));
}

/**
 * The handler for a settle step that failed outside its own checks: said on the board's log, and the next pass finds the run as it was.
 * @param entry the run whose settle step failed
 */
export const settleFailed = (entry: Entry) => (err: unknown): void => log(`${entry.batch ?? entry.ticket.key}: ${messageOf(err)}`);

/**
 * Record how a run ended, for every ticket in it. One that hands its tickets back keeps its workspace (parked); any other has its workspace
 * closed, a `checked` or `done` one included ({@link CONCLUDED}): nobody answers a run that found nothing to do, so its finished agent is not left open.
 * @param ctx the pool the run is on
 * @param entry the run that ended
 * @param outcome how it ended
 */
export const end = (ctx: PoolContext, entry: Entry, outcome: Outcome): void => finishRun(ctx, entry, { outcome });

/** How a run ended, and, for a `wrong-repo` the board acts on, the repository it moves the run to (A11-355). */
type Ending = Readonly<{ outcome: Outcome; movedTo?: string }>;

/**
 * {@link end}, or the end of a run the board moves to the repository its worker named, which is queued again at once and so parks nowhere.
 * A concluded run never parks, whatever else a later change hands back: nobody would answer its agent.
 * What is reported is logged before the run's end, so the end stays the newest event the timeline shows.
 * The pull requests' files are not waited for: until they are read, the run is finished with its files unrecorded, which holds its repository through `overlapWait`.
 * A parked run keeps its ticket In Progress while a person may answer it.
 * @param ctx the pool the run is on
 * @param entry the run that ended
 * @param ending how the run ended, and the repository it moves to
 * @param ending.outcome how the run ended
 * @param ending.movedTo the repository a `wrong-repo` run moves to, when the board moves it
 */
export function finishRun(ctx: PoolContext, entry: Entry, { outcome, movedTo }: Ending): void {
  const parks = movedTo === undefined && entry.workspace !== undefined && HANDED_BACK.has(outcome.kind) && !CONCLUDED.has(outcome.kind);
  if (entry.workspace && !parks) closeWorkspaceLater(ctx, entry.workspace);
  const { name } = runPlace(ctx, entry);
  const record = sessionRecordOf(ctx, entry);
  const members = runMembers(ctx, entry);
  const ends = roundEndsAt(ctx, entry, { members, outcomeOf: () => outcome.kind, pulls: urlsOf(outcome) });
  updateEach(ctx, members, (queue, key) => endedMember(queue, key, { ctx, ends, record, ending: { outcome, movedTo, parks } }));
  afterEnding(ctx, entry, { outcome, movedTo, ends, name });
}

function urlsOf(outcome: Outcome): string[] {
  return "prs" in outcome ? (outcome.prs ?? []).map(({ url }) => url) : [];
}

function sessionRecordOf(ctx: PoolContext, entry: Entry): Readonly<{ session?: string }> {
  const id = entry.workspace === undefined ? undefined : ctx.claudeSessions.get(entry.workspace);
  return id === undefined ? {} : { session: id };
}

function endedMember(queue: Queue, key: string, { ctx, ends, record, ending }: Readonly<{ ctx: PoolContext; ends: ReadonlyMap<string, RoundEnd>; record: Readonly<{ session?: string }>; ending: Ending & Readonly<{ parks: boolean }> }>): Queue {
  const { now } = ctx;
  const recorded = { ...record, ...recordedRound(ends, key) };
  const reported = reportedUnread(queue, { ends, key, at: now() });
  const { outcome, movedTo, parks } = ending;
  return movedTo === undefined ? (parks ? park : finish)(reported, key, { outcome, now: now(), record: recorded }) : reroute(reported, key, { outcome, repo: movedTo, now: now(), record: recorded });
}

function afterEnding(ctx: PoolContext, entry: Entry, { outcome, movedTo, ends, name }: Readonly<{ outcome: Outcome; movedTo: string | undefined; ends: ReadonlyMap<string, RoundEnd>; name: string }>): void {
  appendOutcomes(ctx, ends);
  if (movedTo !== undefined) ctx.wake.run();
  void recordPullsAtEnd(ctx, entry, outcome).catch((err: unknown) => log(`${entry.ticket.key}: the files and heads of its pull requests could not be read (${messageOf(err)}), so its repository is held until the next watch reads them`));
  if (!HANDED_BACK.has(outcome.kind)) for (const member of runMembers(ctx, entry)) void restoreAndLog(ctx, member.ticket.key);
  forgetRun(ctx, name);
}

/**
 * A run that ends with a pull request open is footprinted at once (A11-125): the files of its open pull requests are read as the watch reads them and
 * recorded, so a queued run that shares one with it waits from now, not from the next watch. The reads answer a promise (A11-356), so a start pass can fall between the run ending and its files being recorded: that is the state of a read that
 * failed, in which nothing is recorded and the run holds its repository until a watch records the files (`overlapWait`), so the pass starts nothing that shares one with it. The same read records the head each open pull request is at as the run ends (`outcomeHeads`), which is what a
 * later push answers (A11-153), and, for a run that ends `needs-human`, which of them were changes requested (`outcomeBlocks`, A11-258). That is for a draft or ready pull request, and for a run that ends `needs-human`, which has no result: its pull requests are the
 * round's it continued. Only a draft or ready pull request's files are recorded, as before.
 * Its pull requests are read afresh, not as the watch's sweep read them, since the head and files the run ended with are compared with the pull request later.
 * A run dismissed or handed another round meanwhile is not recorded over from what was read before.
 * @param ctx the pool the run is on
 * @param entry the run that ended
 * @param outcome how it ended
 */
async function recordPullsAtEnd(ctx: PoolContext, entry: Entry, outcome: Outcome): Promise<void> {
  const { codeHost, ownLogin } = ctx;
  const pulls = pullsAtEnd(entry, outcome);
  if (pulls.length === 0) return;
  ownLogin.value ??= await codeHost.readOwnLogin();
  const self = ownLogin.value;
  if (self === null) return;
  for (const { url } of pulls) codeHost.refreshPull?.(url);
  const readable = await readPullsAtEnd(ctx, pulls, self);
  if (readable === null) return log(`${entry.ticket.key}: the files and heads of its pull requests could not be read, so its repository is held until the next watch reads them`);
  recordReadPulls(ctx, { key: entry.ticket.key, outcome, readable });
}

function pullsAtEnd(entry: Entry, outcome: Outcome) {
  const isDraftOrReady = outcome.kind === "draft-pr" || outcome.kind === "ready-pr";
  return isDraftOrReady || outcome.kind === "needs-human" ? pullsOf({ outcome, review: entry.review, opened: entry.opened }) : [];
}

async function readPullsAtEnd(ctx: PoolContext, pulls: readonly { url: string }[], self: string): Promise<readonly { url: string; read: PullFeedback }[] | null> {
  const reads = await readEach(pulls, async ({ url }) => ({ url, read: await readFeedbackOf(ctx, url, self) }));
  const readable = reads.filter((pull): pull is { url: string; read: PullFeedback } => pull.read !== null);
  return readable.length < reads.length ? null : readable;
}

function recordReadPulls(ctx: PoolContext, { key, outcome, readable }: Readonly<{ key: string; outcome: Outcome; readable: readonly { url: string; read: PullFeedback }[] }>): void {
  const latest = ctx.store.get().entries.find((each) => each.ticket.key === key);
  if (latest?.phase !== "finished") return;
  const isDraftOrReady = outcome.kind === "draft-pr" || outcome.kind === "ready-pr";
  const open = readable.filter(({ read }) => read.state === "open");
  const blocked = outcome.kind === "needs-human" ? blockedPullsOf(open) : {};
  update(ctx, (queue) => recordOutcomeBlocks(recordOutcomeHeads(isDraftOrReady ? recordPullFiles(queue, key, pullFilesOf(open)) : queue, key, headCommitsOf(open)), key, blocked));
}

/**
 * Put back the tickets of finished runs that ended without a pull request and still hold the record of a move: a restore the tracker refused, or a
 * run a restart crashed. A handed-back run keeps its ticket In Progress while a person may still answer its agent, so it is left alone here, and
 * Dismiss or a later retry settles it.
 * @param ctx the pool
 */
export async function restoreStranded(ctx: PoolContext): Promise<void> {
  const { store } = ctx;
  const stranded = store.get().entries.filter((e) => e.phase === "finished" && e.movedFrom !== undefined && !isParked(e) && !HANDED_BACK.has(e.outcome?.kind ?? "") && e.outcome?.kind !== "done");
  for (const { ticket } of stranded) await restoreAndLog(ctx, ticket.key);
}

/**
 * {@link restoreWorkingState}, with a refusal written to the board's log: a caller that nothing waits on, and the next pass tries again.
 * @param ctx the pool
 * @param key the ticket's key
 */
const restoreAndLog = (ctx: PoolContext, key: string): Promise<void> => restoreWorkingState(ctx, key).catch((err) => log(messageOf(err)));

/**
 * Put a ticket the board moved back in the state it came from, for a run that ended without a pull request. Only while the ticket is still in
 * the state the board moved it to: a person who has moved it since is left to it. Either way the record goes, once the tracker has answered.
 * Waits for the move that recorded it, which may still be on its way to the tracker. Throws, with the tracker's reason, when the tracker refuses,
 * and keeps the record, so the next pass tries again.
 * A run that opened a pull request is never put back, since the tracker's own integration takes its ticket from there; nor is a review round or a `done` run, whose ticket the board completed.
 * @param ctx the pool
 * @param key the ticket's key
 */
export async function restoreWorkingState(ctx: PoolContext, key: string): Promise<void> {
  const { pendingMoves, source, store } = ctx;
  await pendingMoves.get(key);
  const entry = store.get().entries.find((e) => e.ticket.key === key);
  const needsNoRecord = entry?.movedFrom === undefined || entry.review !== undefined || RESULT_KINDS.has(entry.outcome?.kind ?? "") || entry.outcome?.kind === "done";
  if (needsNoRecord) return;
  const restore = source.restoreState?.bind(source);
  if (restore !== undefined) await restoreLogged(restore, key, entry.movedFrom);
  update(ctx, (queue) => clearMove(queue, key));
}

async function restoreLogged(restore: (key: string, move: StateMove) => Promise<string | null>, key: string, movedFrom: StateMove): Promise<void> {
  const note = await restoredNote(restore, key, movedFrom);
  if (note !== null) log(note);
}

async function restoredNote(restore: (key: string, move: StateMove) => Promise<string | null>, key: string, movedFrom: StateMove): Promise<string | null> {
  try {
    const note = await restore(key, movedFrom);
    return note;
  } catch (err) {
    throw new Error(`${key} could not be put back to ${movedFrom.from}: ${messageOf(err)}`);
  }
}

/**
 * Close a parked run's workspace. Its outcome and its worktrees stay. Throws with herdr's reason when herdr refuses, so the run stays parked.
 * It is asked without holding the loop, since a close takes 250 ms to 1 s and the board thread answers every write meanwhile.
 * A close asked beside this one may already have closed the workspace and unparked the run, and then there is nothing left to refuse.
 * The run is read again after herdr closes the workspace, since a person may have dismissed or retried it meanwhile.
 * @param ctx the pool
 * @param key the ticket's key
 */
export async function close(ctx: PoolContext, key: string): Promise<void> {
  const { herdrCall, settings, store } = ctx;
  const entry = store.get().entries.find((e) => e.ticket.key === key && isParked(e));
  if (entry?.workspace === undefined) return;
  const closed = herdrCall(["--session", settings.herdrSession, "workspace", "close", entry.workspace], HERDR_CALL_MS);
  await closed.then(() => unparkClosed(ctx, key), (err: unknown) => refuseStillParked(ctx, key, err));
}

/**
 * Unparks the run in the same turn herdr's answer arrives in: a turn later, a second close asked beside this one is refused by herdr and still reads the run as parked.
 * @param ctx the pool
 * @param key the ticket's key
 */
function unparkClosed(ctx: PoolContext, key: string): void {
  const { misses, store } = ctx;
  const parked = store.get().entries.find((e) => e.ticket.key === key && isParked(e));
  if (parked === undefined) return;
  misses.delete(runPlace(ctx, parked).name);
  updateEach(ctx, runMembers(ctx, parked), unpark);
}

function refuseStillParked(ctx: PoolContext, key: string, err: unknown): void {
  if (!ctx.store.get().entries.some((e) => e.ticket.key === key && isParked(e))) return;
  throw new Error(`herdr could not close ${key}'s workspace (${herdrRefusal(err)})`);
}
