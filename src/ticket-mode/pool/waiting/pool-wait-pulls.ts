// @ts-check
import { atRefusalLevel } from "../../../herdr-agents/prompt-refusals.ts";
import type { PullFeedback } from "../../../plugins/contracts/code-host.ts";
import { pullLabel } from "../../board-view/pull-label.ts";
import { isSamePull } from "../../board-view/pull-url.ts";
import { openPulls, pullsOf } from "../../board-view/view-types-and-filters.ts";
import { escalationReason } from "../../decisions/escalation.ts";
import { withoutHeldJobs } from "../../merge-holds/ask.ts";
import { recordedHolds } from "../../merge-holds/store.ts";
import { tellPaperworkHold } from "../../paperwork/waiting-note.ts";
import { replyingAccounts } from "../../pool-checks/pool-checks.ts";
import { freshAgentOnce } from "../../pool-resume/pool-fresh-agent.ts";
import { offerToAgentAsync } from "../../pool-resume/pool-resume.ts";
import { utcClock } from "../../pool-resume/resume-prompt.ts";
import { startOwedReviews } from "../../pool-reviewers/pool-wait-own-review.ts";
import { end } from "../../pool-settle/pool-settle.ts";
import { isRoundBeingChecked } from "../../pool-settle/pool-settle/feedback-round.ts";
import { readOpenedRecord } from "../../pull-reading/opened-record.ts";
import { readFeedbackOf } from "../../pull-reading/read-feedback.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { recordFed, recordOpened, recordReviewWait } from "../../queue/queue-wait-pulls.ts";
import { readAnswered, readMissed } from "../../repeated-reads/board-reads.ts";
import { countWait, declaredWait, movesSpent, restartedCount } from "../../review-waits/review-waits.ts";
import { withoutUnacquired } from "../../unacquired-jobs/pull.ts";
import type { FedTrouble } from "../../wait-on/index.types.ts";
import { MERGED_SIG } from "../../wait-on/merged-pull.ts";
import { isAskingForChanges, troubleOf, troublePrompt, WAITED_BLOCK_MINUTES } from "../../wait-on/wait-pulls.ts";
import type { PullTrouble } from "../../wait-on/wait-pulls.types.ts";
import type { PoolContext } from "../pool-context.types.ts";
import { isSameRun, log, messageOf, runMembers, runPlace, updateEach } from "../pool-state.ts";
import { watchableOpened } from "./pool-opened-repos.ts";
import { didTellMerged } from "./pool-wait-merged.ts";
import type { DeclaredMove, FedJudgement, FeedbackReadGiven, JudgedRun, KeptReviewWait, PullAccount, PullRead, PullReads, ReplyAnswer, StandingBlockGiven, StandingPull, Troubles, WatchedPull, WorkerTellOutcome } from "./pool-wait-pulls.types.ts";

/** The least time between two reads of the pull requests of one run: one minute, as the wait's own reads are. */
const MINUTE_MS = 60_000;
const READ_EVERY_MS = MINUTE_MS;

/**
 * Keep the pull requests a running run opened on the run, whatever its outcome lists. Written only when the hook's record holds an address the run does not have, and in a repository the run works in: an address in any other is left in the record, unwatched, and
 * checked again on the next read (`pool-opened-repos.ts`).
 * @param context the pool's context
 * @param entry the running run
 */
export async function recordOpenedPulls(context: PoolContext, entry: Entry): Promise<void> {
  const { pulls: recorded, problem } = readOpenedRecord(runPlace(context, entry).dir);
  sayOnce(context, entry, problem);
  const opened = await watchableOpened(context, entry, recorded);
  if (context.store.get().entries.find((each) => each.ticket.key === entry.ticket.key)?.phase !== "running") return;
  const held = new Set((entry.opened ?? []).map(({ url }) => url));
  if (opened.every(({ url }) => held.has(url))) return;
  updateEach(context, runMembers(context, entry), (queue, key) => recordOpened(queue, key, opened));
  log(`${entry.batch ?? entry.ticket.key} opened ${opened.filter(({ url }) => !held.has(url)).map(({ url }) => pullLabel(url)).join(", ")}, which the board now watches as its own`);
}

/**
 * Say in the log, once for each run and problem, what is wrong with the record of the pull requests a run opened: until it reads whole, one it opened since may not be watched. Nothing recorded earlier is forgotten.
 * @param context the pool's context
 * @param context.recordSaid the problems already said in the log
 * @param entry the run whose record was read
 * @param problem what is wrong with the record, or null when it reads whole
 */
function sayOnce({ recordSaid }: PoolContext, entry: Entry, problem: string | null): void {
  const said = `${entry.ticket.key}: ${problem}`;
  if (problem === null || recordSaid.has(said)) return;
  recordSaid.add(said);
  log(`${entry.batch ?? entry.ticket.key}: ${problem}, so a pull request it opened since the last read may not be watched; the pull requests already recorded still are`);
}

/**
 * Whether `fed` already says the worker was told of `trouble`: the same head and the same kinds, and the prompt was delivered.
 * @param fed what the board recorded for the pull request before, if anything
 * @param trouble the trouble found now
 */
const wasTold = (fed: FedTrouble | undefined, trouble: PullTrouble): boolean => fed?.sig === trouble.sig && fed.told !== undefined;

/**
 * Whether the pull requests of a run were read less than {@link READ_EVERY_MS} ago.
 * @param last when they were last read, if ever
 * @param at the time now
 */
const wasReadRecently = (last: number | undefined, at: number): boolean => last !== undefined && at - last < READ_EVERY_MS;

/**
 * Whether a run's agent sits at a prompt on a `working` note: the only run this watch reads for.
 * @param entry the run
 * @param seen the agent's state as herdr reports it
 */
const isIdleOnWorkingNote = (entry: Entry, seen: string): boolean => entry.phase === "running" && entry.working !== undefined && (seen === "idle" || seen === "done");

/**
 * Watch the pull requests an idle run waits on or opened. Called for a running run on each pass that finds its agent idle or done with a `working` note; at most one read a minute. The worker is told, with one prompt for all of them, of every
 * pull request that has trouble at a head it has not been told of; a prompt herdr refuses is offered again on the next read. A read that sends no such prompt tells the worker what paperwork holds back its own pull requests (HEY-415, `paperwork/waiting-note.ts`). A review asking for changes that has stood for {@link WAITED_BLOCK_MINUTES} minutes, unless the run's declared wait holds it off (HEY-495, `review-waits/`), gets the run one fresh agent, and after that ends the run `needs-human`, naming
 * the pull request and what was done, so it reads Needs you. A pull request that is clear of its trouble drops its record.
 * The feedback watch reads the pull requests of finished runs only, so a run that has not finished gets this watch.
 * The host's reads answer a promise, so the pass does not hold for them, and a read still under way is not started again.
 * @param context the pool's context
 * @param entry the running run
 * @param seen the agent's state as herdr reports it
 */
export function watchWaitedPulls(context: PoolContext, entry: Entry, seen: string): void {
  const { now, pullReadAt, waitReading } = context;
  if (!isIdleOnWorkingNote(entry, seen)) return;
  const place = runPlace(context, entry);
  const last = pullReadAt.get(place.name);
  if (waitReading.has(place.name) || !hasPullsToRead(entry, context.store.get().entries) || wasReadRecently(last, now())) return;
  pullReadAt.set(place.name, now());
  waitReading.add(place.name);
  settleReading(context, entry, place.name);
}

/**
 * Reads and tells the pull requests a run waits on, and frees the name for the next read whatever the outcome.
 * @param context the pool
 * @param entry the run that waits
 * @param name the place the run's reading is held under
 */
async function settleReading(context: PoolContext, entry: Entry, name: string): Promise<void> {
  const { waitReading } = context;
  try {
    await readAndTell(context, entry);
    readAnswered(context, `wait ${entry.ticket.key}`);
  } catch (error) {
    readMissed(context, { key: `wait ${entry.ticket.key}`, service: "github", words: `${entry.ticket.key}: the pull requests it waits on could not be watched (${messageOf(error).split("\n", 1)[0]}); the next watch asks again`, undone: "the pull requests runs wait on are not watched" });
  } finally {
    waitReading.delete(name);
  }
}

/**
 * Whether an idle run has a pull request to look at: one the watch reads over the runs `entries`, or one of its own that may be held for paperwork (HEY-415).
 * @param entry the running run
 * @param entries the board's runs
 */
const hasPullsToRead = (entry: Entry, entries: readonly Entry[]): boolean => watchedPulls(entry, entries).size > 0 || openPulls(entry).length > 0;

/**
 * The pull requests to read for an idle worker, by address: those its `working` note waits on, and those it opened that are not known to have merged or closed. A wait `until: "reviewed"` is marked `reviewIsTheWait`, since its review is the wait's own end.
 * So is every pull request of a review round that asks the person's session about a finding it cannot meet (`contradicts`): the block is what it asked about, so the board neither prompts it for that block nor ends it for standing on it.
 * One it waits on to merge that is a blocker's ({@link blockerPulls}) is not watched: its review and checks are the blocker's run's to answer (HEY-529).
 * @param entry the running run
 * @param entries the board's runs
 */
function watchedPulls(entry: Entry, entries: readonly Entry[]): ReadonlyMap<string, WatchedPull> {
  const waits = entry.working?.waits ?? [];
  const asked = entry.review !== undefined && waits.some((wait) => wait.kind === "session" && wait.escalation === "contradicts");
  const blockers = blockerPulls(entry, entries);
  const waited = waits.flatMap((wait) => (wait.kind === "pullRequest" && !(wait.until === "merged" && blockers.has(wait.url)) ? [[wait.url, { reviewIsTheWait: asked || wait.until === "reviewed" }] as const] : []));
  const opened = openPulls({ opened: entry.opened }).filter(({ url }) => entry.pullStates?.[url] !== "merged" && entry.pullStates?.[url] !== "closed");
  return new Map([...opened.map(({ url }) => [url, { reviewIsTheWait: asked }] as const), ...waited]);
}

/** The pull requests of the blockers of the run `entry`: those last read with its blockers, and those of a blocker's run among `entries`, which may have opened since this run started. */
function blockerPulls(entry: Entry, entries: readonly Entry[]): ReadonlySet<string> {
  const { blockers = [] } = entry;
  const listed = blockers.flatMap(({ pulls = {} }) => Object.keys(pulls));
  const runs = entries.filter(({ ticket }) => blockers.some(({ key }) => key === ticket.key));
  return new Set([...listed, ...runs.flatMap((run) => pullsOf(run)).map(({ url }) => url)]);
}

/**
 * One read of the pull requests an idle run waits on, and what follows from it: the review its own pull request is owed, the prompt, the record, and the hour's end. The run is read again from the store after the reads, since it may have moved on while the host answered.
 * A pull request the run opened and waits on to merge is asked a reviewer once it is open, green and unreviewed (`pool-wait-own-review.ts`): a `working` note is no result outcome, so the board's lists give it none. A block then reaches the worker as
 * the trouble below, and an approval arms the merge that ends the wait.
 * Only the run that was read is ended, and only while it is running, since the prompt is asked of herdr without holding the loop.
 * @param context the pool's context
 * @param started the run as it was when its pull requests were read
 */
async function readAndTell(context: PoolContext, started: Entry): Promise<void> {
  const self = context.ownLogin.value ?? await context.ownLogin.readOnce(context.codeHost);
  if (!isLoginRead(context, self)) return;
  const troubles = await troublesOf(context, started, self);
  const entry = context.store.get().entries.find((each) => each.ticket.key === started.ticket.key);
  if (entry === undefined || !isStillWaiting(context, entry)) return;
  startOwedReviews(context, entry, troubles.reads);
  if (!(await didTellMerged(context, entry, troubles.reads))) await actOnTroubles(context, entry, troubles);
}

/** Tell the worker of `entry` its `troubles`, act on a review that has stood too long, and else say what paperwork holds it, all on `context`. */
async function actOnTroubles(context: PoolContext, entry: Entry, troubles: Troubles): Promise<void> {
  const { fed, prompted } = await tellWorkerAndRecord(context, entry, troubles);
  const isActed = await endOnStandingBlock({ context, entry, troubles, fed });
  if (prompted || isActed) return;
  await tellPaperworkHold({ context, entry, reads: troubles.reads, isStillWaiting: () => isSameRun(context, entry) && isStillWaiting(context, entry) });
}

/** Tells the rule of repeated reads of `context` whether the account the workers use (`self`) was read. */
function isLoginRead(context: PoolContext, self: string | null): self is string {
  const key = "own-login waits";
  if (self !== null) {
    readAnswered(context, key);
    return true;
  }
  readMissed(context, { key, service: "github", words: "the GitHub account the workers use could not be read, so no pull request a run waits on was checked", undone: "the pull requests runs wait on are not watched" });
  return false;
}

/**
 * Tell the worker of the troubles not yet told, and record what was done: the record the run's `working` note holds afterwards.
 * @param context the pool's context
 * @param entry the running run
 * @param troubles the read of the run's pull requests
 */
async function tellWorkerAndRecord(context: PoolContext, entry: Entry, troubles: Troubles): Promise<WorkerTellOutcome> {
  const { now } = context;
  const before = entry.working?.fed ?? {};
  const fresh = [...troubles.found].filter(([url, trouble]) => !wasTold(before[url], trouble));
  const refusal = await tellWorker(context, entry, fresh);
  const fed = fedAfter(troubles, { before, now: now(), delivery: { told: fresh.length > 0 && refusal === null, refusal } });
  if (JSON.stringify(fed) !== JSON.stringify(before)) updateEach(context, runMembers(context, entry), (queue, key) => recordFed(queue, key, fed));
  return { fed, prompted: fresh.length > 0 && refusal === null };
}

/**
 * Give the run one fresh agent when a review has stood too long with its worker idle, or end it `needs-human` once that agent has failed too.
 * @param options what the read of the pass found
 * @param options.context the pool's context
 * @param options.entry the running run
 * @param options.troubles the read of the run's pull requests
 * @param options.fed what the board records for each pull request after this pass
 * @returns whether the run was given a fresh agent or ended
 */
async function endOnStandingBlock({ context, entry, troubles, fed }: StandingBlockGiven): Promise<boolean> {
  const judged = context.store.get().entries.find((each) => each.ticket.key === entry.ticket.key)?.working;
  const block = await standingBlock({ context, entry, troubles, fed });
  const current = context.store.get().entries.find((each) => each.ticket.key === entry.ticket.key);
  if (block === null || current === undefined || !isSameWaitingRun(context, { read: entry, judged }, current)) return false;
  if (!freshAgentOnce(context, current, { site: "standing-block", why: block })) end(context, current, { kind: "needs-human", reason: escalationReason(undefined, block) });
  return true;
}

/**
 * Whether the run of `entry` still waits on its `working` note: it runs, and has not since written `reviewed`, whose round is being read in `context`.
 * @param context the pool's context
 * @param entry the run
 */
const isStillWaiting = (context: PoolContext, entry: Entry): boolean => entry.working !== undefined && entry.phase === "running" && !isRoundBeingChecked(context, entry);

/**
 * Tell the worker, with one prompt, of the pull requests in `fresh`, and say so in the log. Returns herdr's refusal, or null when it took the prompt or there was nothing to tell.
 * @param context the pool's context
 * @param entry the run whose worker is told
 * @param fresh each pull request to tell of, with its trouble
 */
async function tellWorker(context: PoolContext, entry: Entry, fresh: readonly (readonly [string, PullTrouble])[]): Promise<string | null> {
  if (fresh.length === 0) return null;
  const who = entry.batch ?? entry.ticket.key;
  const named = fresh.map(([url]) => pullLabel(url)).join(", ");
  const refusal = await offerToAgentAsync(context, runPlace(context, entry), troublePrompt(fresh.map(([, trouble]) => trouble.line)));
  log(refusal === null ? `${who} was told of ${named}` : atRefusalLevel(`${who} could not be told of ${named}: ${refusal}`, refusal));
  return refusal;
}

/**
 * Whether `current` is still the run that was read, still waits, and has stayed idle on the note that was judged: asking for its replies takes a while, in which its worker may be woken or write a newer outcome.
 * @param context the pool's context
 * @param before the run as it was judged
 * @param before.read the run whose pull requests were read
 * @param before.judged its note before the judgement
 * @param current the run as the store now has it
 */
const isSameWaitingRun = (context: PoolContext, { read, judged }: JudgedRun, current: Entry): boolean =>
  isSameRun(context, read) && isStillWaiting(context, current) && judged?.at === current.working?.at && judged?.idleSince === current.working?.idleSince;

/**
 * Why a standing review is a person's: the first pull request whose changes-requested review has stood for {@link WAITED_BLOCK_MINUTES} minutes with the worker idle and no declared wait holding it off, with what was done about it. Null while none has.
 * @param given what the read of the pass found
 * @param given.context the pool's context
 * @param given.entry the running run
 * @param given.troubles the read of the run's pull requests
 * @param given.fed what the board records for each pull request
 */
async function standingBlock(given: StandingBlockGiven): Promise<string | null> {
  for (const [url, trouble] of given.troubles.found) {
    const reason = await unheldReason(given, url, trouble);
    if (reason !== null) return reason;
  }
  return null;
}

/**
 * Why the standing review of one pull request is a person's, or null while it has not stood long enough or the run's declared wait holds it off.
 * @param given what the read of the pass found
 * @param given.context the pool's context
 * @param given.entry the running run
 * @param given.troubles the read of the run's pull requests
 * @param given.fed what the board records for each pull request
 * @param url the pull request
 * @param trouble the trouble found for it
 */
async function unheldReason({ context, entry, troubles, fed }: StandingBlockGiven, url: string, trouble: PullTrouble): Promise<string | null> {
  const record = fed[url];
  if (!isStandingSince(trouble, record, context.now())) return null;
  const added = await standingAddition(context, entry, { url, reads: troubles.reads });
  return added === null ? null : `${standingReason(url, record)}${added}`;
}

/**
 * Whether the run's declared wait holds off the standing review of one pull request (HEY-495).
 * @param context the pool's context
 * @param started the run whose pull requests were read
 * @param standing the pull request whose review stands
 * @param standing.url its address
 * @param standing.reads what was read of the run's pull requests
 * @returns null while the wait holds it off, else what the standing reason adds: nothing, or that the run has used its moves
 */
async function standingAddition(context: PoolContext, started: Entry, { url, reads }: StandingPull): Promise<string | null> {
  const entry = context.store.get().entries.find((each) => each.ticket.key === started.ticket.key);
  const wait = entry?.working === undefined ? null : declaredWait(entry.working, blockedPulls(reads), context.now());
  if (entry === undefined || wait === null) return "";
  return countMove(context, entry, { url, head: reads.get(url)?.head ?? "", wait });
}

/**
 * The open pull requests that now have a review asking for changes.
 * @param reads what was read of the run's pull requests
 */
const blockedPulls = (reads: Troubles["reads"]): string[] => [...reads].filter(([, read]) => read.state === "open" && isAskingForChanges(read)).map(([url]) => url);

/**
 * Count the move of a wait that would hold a standing review off, and keep the count. A worker's reply, asked for only once the moves are spent, starts it over.
 * @param context the pool's context
 * @param entry the run that declared the wait
 * @param move the wait and the pull request it holds off
 * @param move.url the pull request
 * @param move.head the head the review stands on
 * @param move.wait the declared wait
 * @returns null while the wait holds the review off, or the replies could not be read; else that the run has used its moves
 */
async function countMove(context: PoolContext, entry: Entry, { url, head, wait }: DeclaredMove): Promise<string | null> {
  const at = context.now();
  const declared = { head, until: wait.until };
  const { allowed, record } = countWait(entry.reviewWaits?.[url], declared, at);
  const answer = allowed ? "not-needed" : await readReplyAnswer(context, url, record.since);
  if (answer === "unknown") return null;
  if (answer === "not-replied") return movesSpent(wait);
  keepReviewWait(context, entry, { url, wait: answer === "replied" ? restartedCount(declared, at) : record });
  return null;
}

/**
 * What the code host says of a comment by the worker on the pull request since `since`: it replied, it did not, or it is not known because the host could not be asked.
 * @param context the pool's context
 * @param url the pull request
 * @param since when the count of moves began
 */
async function readReplyAnswer(context: PoolContext, url: string, since: number): Promise<ReplyAnswer> {
  const self = context.ownLogin.value;
  if (self === null || typeof context.codeHost.readReplies !== "function") return "not-replied";
  context.codeHost.refreshPull?.(url);
  const replies = await context.codeHost.readReplies(url, { since, authors: await replyingAccounts(self) });
  if (replies === null) return "unknown";
  return replies.length > 0 ? "replied" : "not-replied";
}

/**
 * Keep the count of the run's moves for one pull request on every ticket of the run, writing only what changed.
 * @param context the pool's context
 * @param entry the running run
 * @param counted the pull request and its count
 * @param counted.url the pull request
 * @param counted.wait the count
 */
function keepReviewWait(context: PoolContext, entry: Entry, { url, wait }: KeptReviewWait): void {
  if (!isSameRun(context, entry) || JSON.stringify(entry.reviewWaits?.[url]) === JSON.stringify(wait)) return;
  updateEach(context, runMembers(context, entry), (queue, key) => recordReviewWait(queue, key, { url, wait }));
}

/**
 * Whether a review asking for changes has stood for {@link WAITED_BLOCK_MINUTES} minutes since the board first saw it.
 * @param trouble the trouble found now
 * @param record what the board recorded for the pull request, if anything
 * @param now the time now, in milliseconds
 */
function isStandingSince(trouble: PullTrouble, record: FedTrouble | undefined, now: number): record is FedTrouble {
  if (record === undefined || !trouble.changes) return false;
  return now - record.since >= WAITED_BLOCK_MINUTES * MINUTE_MS;
}

/**
 * What the standing block of one pull request says, with what was done about it.
 * @param url the pull request
 * @param record what the board recorded for the pull request
 */
function standingReason(url: string, record: FedTrouble): string {
  const done = record.told === undefined ? `its worker could not be told (${record.refusal ?? "its prompt was refused"})` : `its worker was told at ${utcClock(record.told)} and has not pushed`;
  return `${pullLabel(url)} has had a review asking for changes since ${utcClock(record.since)}, and the run is idle waiting on it: ${done}`;
}

/**
 * What the board recorded for each trouble after this pass, and every record of a merge the worker was told of, which has no trouble: the time it first saw the same trouble kept, the delivery of its prompt kept or made now, and a refusal said. A pull request that could not be read keeps the record it had, so a
 * read that failed neither tells the worker again nor starts the hour over.
 * @param troubles the read of the run's pull requests
 * @param troubles.found the trouble found for each pull request
 * @param troubles.unread the pull requests the host could not be asked about
 * @param options what the pass knows
 * @param options.before what the board recorded for each pull request before this pass
 * @param options.now the time now, in milliseconds
 * @param options.delivery whether the prompt was delivered in this pass (`told`), and herdr's refusal of it if not (`refusal`, or null)
 */
function fedAfter(
  { found, unread }: Pick<Troubles, "found" | "unread">,
  { before, now, delivery }: FedJudgement,
): Record<string, FedTrouble> {
  const kept = Object.entries(before).filter(([url, record]) => unread.has(url) || record.sig === MERGED_SIG);
  return Object.fromEntries([...kept, ...[...found].map(([url, trouble]) => {
    const earlier = before[url]?.sig === trouble.sig ? before[url] : undefined;
    const told = wasTold(earlier, trouble) ? earlier?.told : (delivery.told ? now : undefined);
    const refusal = told === undefined ? delivery.refusal ?? earlier?.refusal : undefined;
    return [url, { sig: trouble.sig, since: earlier?.since ?? now, ...(told !== undefined && { told }), ...(!(refusal === null || refusal === undefined) && { refusal }) }] as const;
  })]);
}

/**
 * The pull requests of a run read once. A pull request the host could not be asked about is said, and is not read as clear: the next watch asks again.
 * @param context the pool's context
 * @param entry the run
 * @param self the GitHub account the workers use
 */
async function troublesOf(context: PoolContext, entry: Entry, self: string): Promise<Troubles> {
  const found = new Map<string, PullTrouble>();
  const unread = new Set<string>();
  const reads = new Map<string, PullFeedback>();
  for (const [url, wait] of watchedPulls(entry, context.store.get().entries)) {
    const read = await readOrLogFailure({ context, entry, url, self });
    sortRead({ found, unread, reads }, { url, read, trouble: read === null ? null : troubleOf(url, read, wait) });
  }
  return { found, unread, reads };
}

/**
 * Read one pull request for the wait; a read that fails is said in the log and comes back as null.
 * @param options what the read needs
 * @param options.context the pool's context
 * @param options.entry the run that waits: a pull request of its own is read without the jobs no runner took (HEY-394)
 * @param options.url the pull request
 * @param options.self the GitHub account the workers use
 */
async function readOrLogFailure({ context, entry, url, self }: FeedbackReadGiven): Promise<PullFeedback | null> {
  const key = `wait-pull ${entry.ticket.key} ${url}`;
  try {
    return await answeredForWait(context, entry, { url, self });
  } catch (error) {
    readMissed(context, { key, service: "github", words: `${entry.ticket.key}: ${url} could not be read for the wait (${messageOf(error).split("\n", 1)[0]}); the next watch asks again`, undone: "the pull requests runs wait on are not watched" });
    return null;
  }
}

/** {@link readForWait}, with a read that answered told to the rule of repeated reads. It reads for the run `entry`, as `account`, on the board of `context`. */
async function answeredForWait(context: PoolContext, entry: Entry, account: PullAccount): Promise<PullFeedback | null> {
  const read = await readForWait(context, entry, account);
  if (read !== null) readAnswered(context, `wait-pull ${entry.ticket.key} ${account.url}`);
  return read;
}

/** The feedback on `url` of the board of `context`, read as `self`, as the wait of `entry` is told of it. */
async function readForWait(context: PoolContext, entry: Entry, { url, self }: PullAccount): Promise<PullFeedback | null> {
  const read = await readFeedbackOf(context, url, self);
  if (read === null) return null;
  const isOwn = openPulls(entry).some((pull) => isSamePull(pull.url, url));
  const excused = withoutHeldJobs(recordedHolds(context.settings.stateDir)?.[url], read);
  return isOwn ? withoutUnacquired(context, url, excused) : excused;
}

/**
 * Put one pull request's read into the reads it was read for, and its trouble, if any, into the troubles found.
 * @param sets the maps and set being filled
 * @param sets.found the trouble found for each pull request
 * @param sets.unread the pull requests the host could not be asked about
 * @param sets.reads what the host said of each pull request that was read
 * @param pull the pull request read
 * @param pull.url the pull request
 * @param pull.read what the host said, or null when it could not be asked
 * @param pull.trouble the trouble found in what was read, or null
 */
function sortRead(
  { found, unread, reads }: PullReads,
  { url, read, trouble }: PullRead,
): void {
  if (read === null) unread.add(url);
  else reads.set(url, read);
  if (trouble !== null) found.set(url, trouble);
}
