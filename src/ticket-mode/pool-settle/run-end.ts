// @ts-check

/** How a run is ended and held: the end of a run and what its end starts, the refusal of an outcome, and the restore of a ticket the board moved. */
import { attemptAsync } from "../../lib/attempt.ts";
import type { StateMove } from "../../plugins/contracts/tracker-records.types.ts";
import { CONCLUDED, HANDED_BACK, pullsOf, RESULT_KINDS } from "../board-view/view-types-and-filters.ts";
import { isParked } from "../board-view/waits/crashed-blockers.ts";
import { lostLine } from "../outside-calls/outage-lines.ts";
import { closeWorkspaceLater } from "../pool/pool-close.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { HERDR_CALL_MS, herdrRefusal } from "../pool/pool-herdr.ts";
import { forgetRun, log, messageOf, runMembers, runPlace, update, updateEach } from "../pool/pool-state.ts";
import { underWay } from "../pool/work-under-way.ts";
import { readFeedbackOf } from "../pull-reading/read-feedback.ts";
import type { Entry, Outcome, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { clearMove } from "../queue/queue-entries-and-outcomes.ts";
import { reroute } from "../queue/queue-reroute.ts";
import { finish, park, recordPullFiles, unpark } from "../queue/queue-transitions.ts";
import { recordOutcomeBlocks, recordOutcomeHeads } from "../queue/review/queue-pull-heads.ts";
import { readAnswered, readMissed } from "../repeated-reads/board-reads.ts";
import { MERGED_SIG } from "../wait-on/merged-pull.ts";
import { sendBackBeforeParking } from "./pool-outcome-send-back.ts";
import type { RefusedOutcome } from "./pool-outcome-send-back.types.ts";
import { readEach } from "./pool-reads.ts";
import { blockedPullsOf, headCommitsOf, pullFilesOf } from "./pull-reads.ts";
import { appendOutcomes, recordedRound, reportedUnread, roundEndsAt } from "./round-records.ts";
import type { AfterEndingArguments, EndedMemberArguments, Ending, HeldWork, PullUrl, ReadPull, ReadPullsRecord, RestoreWorking, SessionRecord } from "./run-end.types.ts";

/**
 * Runs `work` while the run holds its place in `attaching`, so a tick that sees the same outcome file meanwhile does not start it twice. Does nothing when the run is held already.
 * @param context the pool the run is on
 * @param entry the run whose place in `attaching` is held
 * @param work the work to run while the run is held
 */
export async function whileHolding(context: PoolContext, entry: Entry, work: HeldWork): Promise<void> {
  const { attaching } = context;
  const { name } = runPlace(context, entry);
  if (attaching.has(name)) return;
  attaching.add(name);
  await workWhileHeld(attaching, name, work);
}

async function workWhileHeld(attaching: Set<string>, name: string, work: HeldWork): Promise<void> {
  try {
    await work();
  } finally {
    attaching.delete(name);
  }
}

/**
 * An outcome the board cannot end `entry`'s run on, the board's words in `refused`, read by the pool in `context`: sent back to its live worker once, and on the run's second refused outcome (or a send-back that cannot
 * be made) the run ends `needs-human` with the refusal's words, as it always did (A11-489). The `refused` mark of a kind `parseOutcome` refused is not recorded.
 */
export function refuseOnce(context: PoolContext, entry: Entry, refused: RefusedOutcome): void {
  const sendBack = sendBackBeforeParking(context, entry, { ...refused, park: (current) => end(context, current, { kind: "needs-human", reason: refused.refusal }) });
  void underWay(context, `${entry.ticket.key}: the send-back of its refused outcome`, sendBack).catch(settleFailed(entry));
}

/**
 * The handler for a settle step that failed outside its own checks: said on the board's log, and the next pass finds the run as it was.
 * @param entry the run whose settle step failed
 */
export const settleFailed = (entry: Entry) => (error: unknown): void => log(lostLine(`${entry.batch ?? entry.ticket.key}: ${messageOf(error)}`));

/**
 * Record how a run ended, for every ticket in it. One that hands its tickets back keeps its workspace (parked); any other has its workspace
 * closed, a `checked` or `done` one included ({@link CONCLUDED}): nobody answers a run that found nothing to do, so its finished agent is not left open.
 * @param context the pool the run is on
 * @param entry the run that ended
 * @param outcome how it ended
 */
export const end = (context: PoolContext, entry: Entry, outcome: Outcome): void => finishRun(context, entry, { outcome });

/** How a run ended, and, for a `wrong-repo` the board acts on, the repository it moves the run to (A11-355). */

/**
 * {@link end}, or the end of a run the board moves to the repository its worker named, which is queued again at once and so parks nowhere.
 * A concluded run never parks, whatever else a later change hands back: nobody would answer its agent.
 * What is reported is logged before the run's end, so the end stays the newest event the timeline shows.
 * The pull requests' files are not waited for: until they are read, the run is finished with its files unrecorded, which holds its repository through `overlapWait`.
 * A parked run keeps its ticket In Progress while a person may answer it.
 * @param context the pool the run is on
 * @param entry the run that ended
 * @param ending how the run ended, and the repository it moves to
 * @param ending.outcome how the run ended
 * @param ending.movedTo the repository a `wrong-repo` run moves to, when the board moves it
 */
export function finishRun(context: PoolContext, entry: Entry, { outcome, movedTo }: Ending): void {
  const parks = movedTo === undefined && entry.workspace !== undefined && HANDED_BACK.has(outcome.kind) && !CONCLUDED.has(outcome.kind);
  if (!parks && entry.workspace) closeWorkspaceLater(context, entry.workspace);
  const { name } = runPlace(context, entry);
  const record = sessionRecordOf(context, entry);
  const members = runMembers(context, entry);
  const ends = roundEndsAt(context, entry, { members, outcomeOf: () => outcome.kind, pulls: urlsOf(outcome) });
  updateEach(context, members, (queue, key) => endedMember(queue, key, { context, ends, record, ending: { outcome, movedTo, parks } }));
  afterEnding(context, entry, { outcome, movedTo, ends, name });
}

function urlsOf(outcome: Outcome): string[] {
  return "prs" in outcome ? (outcome.prs ?? []).map(({ url }) => url) : [];
}

function sessionRecordOf(context: PoolContext, entry: Entry): SessionRecord {
  const id = entry.workspace === undefined ? undefined : context.claudeSessions.get(entry.workspace);
  return id === undefined ? {} : { session: id };
}

function endedMember(queue: Queue, key: string, { context, ends, record, ending }: EndedMemberArguments): Queue {
  const { now } = context;
  const recorded = { ...record, ...recordedRound(ends, key) };
  const reported = reportedUnread(queue, { ends, key, at: now() });
  const { outcome, movedTo, parks } = ending;
  return movedTo === undefined ? (parks ? park : finish)(reported, key, { outcome, now: now(), record: recorded }) : reroute(reported, key, { outcome, repo: movedTo, now: now(), record: recorded });
}

function afterEnding(context: PoolContext, entry: Entry, { outcome, movedTo, ends, name }: AfterEndingArguments): void {
  appendOutcomes(context, ends);
  if (movedTo === undefined) tellMergedEnd(context, entry, toldMergedOf(entry));
  else context.wake.run();
  const recording = underWay(context, `${entry.ticket.key}: the reads of its pull requests at its run's end`, recordPullsAtEnd(context, entry, outcome));
  void recording.catch((error: unknown) => log(`${entry.ticket.key}: the files and heads of its pull requests could not be read (${messageOf(error)}), so its repository is held until the next watch reads them`));
  if (!HANDED_BACK.has(outcome.kind)) for (const { ticket } of runMembers(context, entry)) void underWay(context, `${ticket.key}: the restore of its ticket`, restoreAndLog(context, ticket.key));
  forgetRun(context, name);
}

/**
 * A run that ends with a pull request open is footprinted at once (A11-125): the files of its open pull requests are read as the watch reads them and
 * recorded, so a queued run that shares one with it waits from now, not from the next watch. The reads answer a promise (A11-356), so a start pass can fall between the run ending and its files being recorded: that is the state of a read that
 * failed, in which nothing is recorded and the run holds its repository until a watch records the files (`overlapWait`), so the pass starts nothing that shares one with it. The same read records the head each open pull request is at as the run ends (`outcomeHeads`), which is what a
 * later push answers (A11-153), and, for a run that ends `needs-human`, which of them were changes requested (`outcomeBlocks`, A11-258). That is for a draft or ready pull request, and for a run that ends `needs-human`, which has no result: its pull requests are the
 * round's it continued. Only a draft or ready pull request's files are recorded, as before.
 * Its pull requests are read afresh, not as the watch's sweep read them, since the head and files the run ended with are compared with the pull request later.
 * A run dismissed or handed another round meanwhile is not recorded over from what was read before.
 * @param context the pool the run is on
 * @param entry the run that ended
 * @param outcome how it ended
 */
async function recordPullsAtEnd(context: PoolContext, entry: Entry, outcome: Outcome): Promise<void> {
  const { codeHost, ownLogin } = context;
  const pulls = pullsAtEnd(entry, outcome);
  if (pulls.length === 0) return;
  ownLogin.value ??= await codeHost.readOwnLogin();
  const self = ownLogin.value;
  if (self === null) return;
  for (const { url } of pulls) codeHost.refreshPull?.(url);
  const readable = await readPullsAtEnd(context, pulls, self);
  if (readable === null) return noteUnreadAtEnd(context, entry);
  recordPullsRead(context, entry, { outcome, readable });
}

/** Records on `context` the `outcome` of the run `entry` and its `readable` pull requests, as read when it ended, and tells of the merged ones. */
function recordPullsRead(context: PoolContext, entry: Entry, { outcome, readable }: Pick<ReadPullsRecord, "outcome" | "readable">): void {
  recordReadPulls(context, { key: entry.ticket.key, outcome, readable });
  tellMergedEnd(context, entry, readable.filter(({ read }) => read.state === "merged").map(({ url }) => url));
}

/** The pull requests the worker of `entry` was told had merged. PURE. */
const toldMergedOf = (entry: Entry): string[] => Object.entries(entry.working?.fed ?? {}).filter(([, record]) => record.sig === MERGED_SIG).map(([url]) => url);

/** Tells the pool of `context` that each ticket of the run `entry` ended with the pull requests at `urls` merged, when there is one (HEY-530): the next step then waits for no timer. */
function tellMergedEnd(context: PoolContext, entry: Entry, urls: readonly string[]): void {
  if (urls.length === 0) return;
  for (const member of runMembers(context, entry)) context.mergedEnd.run(member.ticket.key, urls);
}

/** Tells the rule of repeated reads of `context` that the pull requests of `entry` could not be read at its run's end: the next watch reads them, and counts its own failures. */
function noteUnreadAtEnd(context: PoolContext, entry: Entry): void {
  const { key } = entry.ticket;
  readMissed(context, { key: `run-end ${key}`, service: "github", words: `${key}: the files and heads of its pull requests could not be read, so its repository is held until the next watch reads them`, undone: "pull request feedback is not checked" });
}

function pullsAtEnd(entry: Entry, outcome: Outcome) {
  const isDraftOrReady = outcome.kind === "draft-pr" || outcome.kind === "ready-pr";
  return isDraftOrReady || outcome.kind === "needs-human" ? pullsOf({ outcome, review: entry.review, opened: entry.opened }) : [];
}

async function readPullsAtEnd(context: PoolContext, pulls: readonly PullUrl[], self: string): Promise<readonly ReadPull[] | null> {
  const reads = await readEach(pulls, async ({ url }) => ({ url, read: await readFeedbackOf(context, url, self) }));
  const readable = reads.filter((pull): pull is ReadPull => pull.read !== null);
  return readable.length < reads.length ? null : readable;
}

function recordReadPulls(context: PoolContext, { key, outcome, readable }: ReadPullsRecord): void {
  readAnswered(context, `run-end ${key}`);
  const latest = context.store.get().entries.find((each) => each.ticket.key === key);
  if (latest?.phase !== "finished") return;
  const isDraftOrReady = outcome.kind === "draft-pr" || outcome.kind === "ready-pr";
  const open = readable.filter(({ read }) => read.state === "open");
  const blocked = outcome.kind === "needs-human" ? blockedPullsOf(open) : {};
  update(context, (queue) => {
    const withFiles = isDraftOrReady ? recordPullFiles(queue, key, pullFilesOf(open)) : queue;
    return recordOutcomeBlocks(recordOutcomeHeads(withFiles, key, headCommitsOf(open)), key, blocked);
  });
}

/**
 * Put back the tickets of finished runs that ended without a pull request and still hold the record of a move: a restore the tracker refused, or a
 * run a restart crashed. A handed-back run keeps its ticket In Progress while a person may still answer its agent, so it is left alone here, and
 * Dismiss or a later retry settles it.
 * @param context the pool
 */
export async function restoreStranded(context: PoolContext): Promise<void> {
  const { store } = context;
  const stranded = store.get().entries.filter((each) => each.phase === "finished" && each.movedFrom !== undefined && !isParked(each) && !HANDED_BACK.has(each.outcome?.kind ?? "") && each.outcome?.kind !== "done");
  for (const { ticket } of stranded) await restoreAndLog(context, ticket.key);
}

/**
 * {@link restoreWorkingState}, with a refusal written to the board's log: a caller that nothing waits on, and the next pass tries again.
 * @param context the pool
 * @param key the ticket's key
 */
const restoreAndLog = async (context: PoolContext, key: string): Promise<void> => {
  const restored = await attemptAsync(() => restoreWorkingState(context, key));
  if (!restored.ok) log(messageOf(restored.error));
};

/**
 * Put a ticket the board moved back in the state it came from, for a run that ended without a pull request. Only while the ticket is still in
 * the state the board moved it to: a person who has moved it since is left to it. Either way the record goes, once the tracker has answered.
 * Waits for the move that recorded it, which may still be on its way to the tracker. Throws, with the tracker's reason, when the tracker refuses,
 * and keeps the record, so the next pass tries again.
 * A run that opened a pull request is never put back, since the tracker's own integration takes its ticket from there; nor is a review round or a `done` run, whose ticket the board completed.
 * @param context the pool
 * @param key the ticket's key
 */
export async function restoreWorkingState(context: PoolContext, key: string): Promise<void> {
  const { pendingMoves, source, store } = context;
  await pendingMoves.get(key);
  const entry = store.get().entries.find((each) => each.ticket.key === key);
  const needsNoRecord = entry?.movedFrom === undefined || entry.review !== undefined || RESULT_KINDS.has(entry.outcome?.kind ?? "") || entry.outcome?.kind === "done";
  if (needsNoRecord) return;
  const restore = source.restoreState?.bind(source);
  if (restore !== undefined) await restoreLogged(restore, key, entry.movedFrom);
  update(context, (queue) => clearMove(queue, key));
}

async function restoreLogged(restore: RestoreWorking, key: string, movedFrom: StateMove): Promise<void> {
  const note = await restoredNote(restore, key, movedFrom);
  if (note !== null) log(note);
}

async function restoredNote(restore: RestoreWorking, key: string, movedFrom: StateMove): Promise<string | null> {
  try {
    const note = await restore(key, movedFrom);
    return note;
  } catch (error) {
    throw new Error(`${key} could not be put back to ${movedFrom.from}: ${messageOf(error)}`, { cause: error });
  }
}

/**
 * Close a parked run's workspace. Its outcome and its worktrees stay. Throws with herdr's reason when herdr refuses, so the run stays parked.
 * It is asked without holding the loop, since a close takes 250 ms to 1 s and the board thread answers every write meanwhile.
 * A close asked beside this one may already have closed the workspace and unparked the run, and then there is nothing left to refuse.
 * The run is read again after herdr closes the workspace, since a person may have dismissed or retried it meanwhile.
 * @param context the pool
 * @param key the ticket's key
 */
export async function close(context: PoolContext, key: string): Promise<void> {
  const { herdrCall, settings, store } = context;
  const entry = store.get().entries.find((each) => each.ticket.key === key && isParked(each));
  if (entry?.workspace === undefined) return;
  const closed = herdrCall(["--session", settings.herdrSession, "workspace", "close", entry.workspace], HERDR_CALL_MS);
  const result = await attemptAsync(() => closed);
  if (result.ok) unparkClosed(context, key);
  else refuseStillParked(context, key, result.error);
}

/**
 * Unparks the run in the same turn herdr's answer arrives in: a turn later, a second close asked beside this one is refused by herdr and still reads the run as parked.
 * @param context the pool
 * @param key the ticket's key
 */
function unparkClosed(context: PoolContext, key: string): void {
  const { misses, store } = context;
  const parked = store.get().entries.find((each) => each.ticket.key === key && isParked(each));
  if (parked === undefined) return;
  misses.delete(runPlace(context, parked).name);
  updateEach(context, runMembers(context, parked), unpark);
}

function refuseStillParked(context: PoolContext, key: string, error: unknown): void {
  if (context.store.get().entries.every((each) => !(each.ticket.key === key && isParked(each)))) return;
  throw new Error(`herdr could not close ${key}'s workspace (${herdrRefusal(error)})`);
}
