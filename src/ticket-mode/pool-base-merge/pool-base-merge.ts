// @ts-check
import { attemptAsync } from "../../lib/attempt.ts";
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import { baseMergeWords } from "../board-view/base-merge-words.ts";
import { doesResumeOnConflict,isParked } from "../board-view/pull-status-and-notes.ts";
import { parsePull } from "../board-view/pull-url.ts";
import type { CheckHead } from "../board-view/view-types-and-filters.ts";
import { CONCLUDED, openPulls } from "../board-view/view-types-and-filters.ts";
import { isBoardStopping, untilStop } from "../pool/board-stop.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { underWay } from "../pool/work-under-way.ts";
import { askUpdate } from "../pool-checks/pool-checks.ts";
import { baseMergeLines } from "../pool-settle/pool-outcome.ts";
import type { BaseMerge } from "../pool-settle/pool-outcome.types.ts";
import { readEach } from "../pool-settle/pool-reads.ts";
import { unwatchedPullsOf } from "../pull-reading/kept-pulls.ts";
import { readFeedbackOf } from "../pull-reading/read-feedback.ts";
import { conflictFields, conflictRoundFeedback, isConflictRoundLeft as conflictRoundLeft,isConflictRoundLeft } from "../queue/queue-conflict-rounds.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { find, reviewRound, SETTLED } from "../queue/queue-entries-and-outcomes.ts";
import { restoreStep } from "../queue/queue-round-restore.ts";
import { onStepBelow } from "../queue/queue-stacked-step.ts";
import { logEvent, shortReason } from "../queue/run-log.ts";
import type { BaseMergeStep } from "../queue/run-log.types.ts";
import { readAnswered, readMissed } from "../repeated-reads/board-reads.ts";
import { isRestackProblemNote } from "../stacked-pulls/stack-restack.ts";
import { conflictLine } from "../worker-files/worker-files.ts";
import type { BaseMergeSettle, ConflictListing, DecideAfterListingInput, DecideRoundInput, ExecFailure, HeadedPull, KeptListingInput, KeptMergeInput, KeptRoundInput, Listing, ListingPlace, OpenPull, ReadOpenKeptInput,RefusalInput, RememberInput, StopBeforeAskInput, WasTriedInput } from "./pool-base-merge.types.ts";
import { listedWithin } from "./pool-base-merge-listing.ts";
import { sweepUnheldPulls } from "./pool-base-merge-unheld.ts";
export { restoreAfterRound } from "../queue/queue-round-restore.ts";
/** The steps that are events of the run's log: the others are the sweep's own bookkeeping. */
const LOGGED: ReadonlySet<BaseMerge["step"]> = new Set<BaseMerge["step"]>(["merging", "behind", "round", "waiting", "capped", "held"]);

/** How long the host's merge of a base may leave a pull request at the head it was read at, before the board takes the conflict as real: GitHub answers 202 when it starts the merge, and a merge it then fails leaves the head where it was. */
export const MERGE_GRACE_MS = 10 * 60_000;

/**
 * The commit `origin/<base>` is at in `clone`, which the listing fetched, or null when it cannot be read. It tells a conflict at a base that moved from one at a base that did not. Never rejects.
 * @param context the pool's context, with its git
 * @param clone the clone the listing fetched into
 * @param base the branch the pull request merges into
 */

/**
 * Whether a worker holds a workspace in the run, or is starting one. PURE.
 * @param entry the run's board entry
 */
export const hasWorkspace = (entry: Entry): boolean => entry.workspace !== undefined || entry.phase === "starting" || entry.phase === "running";

/**
 * Whether the pull request is one of the run's own, the ones its outcome or round names. PURE.
 * @param entry the run's board entry
 * @param url the pull request's address
 */
const doesOwnPull = (entry: Entry, url: string): boolean => entry.phase === "finished" && openPulls(entry).some((pull) => pull.url === url);

/**
 * Whether a finished run ended with nothing more to do, or was stopped by a person: it is not woken for a pull request its outcome does not name. PURE.
 * @param entry the run's board entry
 */
const isConcluded = (entry: Entry): boolean => CONCLUDED.has(entry.outcome?.kind ?? "") || entry.outcome?.kind === "stopped";

/**
 * Whether `entry` is still a run whose kept pull requests are looked at: it is on the queue, the tracker has not settled its ticket, and it holds a workspace or may take a round.
 * @param entry the run's board entry, when it is on the queue
 */
const isStillKept = (entry: Entry | undefined): entry is Entry => entry !== undefined && !SETTLED.has(entry.trackerState ?? "") && doesLookAtKept(entry);

/**
 * Whether a run's kept pull requests are looked at: a run that holds a workspace has them recorded as waiting, and one that may take a round has them answered. A talk session and a round already queued read nothing.
 * @param entry the run's board entry
 */
const doesLookAtKept = (entry: Entry): boolean => hasWorkspace(entry) || doesTakeRound(entry);

/**
 * Whether the board may start a conflict round on `entry` for a pull request its outcome does not name: it is queued as a fresh run (not a round already, not a talk session), or it is finished with no workspace open, and not concluded.
 * @param entry the run's board entry
 */
function doesTakeRound(entry: Entry): boolean {
  if (SETTLED.has(entry.trackerState ?? "")) return false;
  if (entry.phase === "queued") return entry.review === undefined && entry.talk !== true;
  return entry.phase === "finished" && !isParked(entry) && !isConcluded(entry);
}

/**
 * Sweep the open pull requests of every ticket on the queue that the finished runs' watch (`watchFeedback`) does not read: the next step's earlier pull requests while it is queued, running or planned, the ones kept across a re-queue,
 * and the ones of a run that ended asking a person. Then the open pull requests no ticket holds ({@link sweepUnheldPulls}). Sweeps never overlap. Resolves to whether a conflict round was queued, which the caller answers by letting the pool start it. Never rejects.
 * Every open pull request the board opened is looked at, whatever phase its run is in: a pull request of a ticket queued for its next step, queued again, or whose run ended asking a person is in no finished run's record, so `watchFeedback` does not read it.
 * @param context the pool's context
 */
export async function watchKeptPulls(context: PoolContext): Promise<boolean> {
  return context.keptSweep.runAlone(false, async () => {
    let isQueued = false;
    const swept = await attemptAsync(async () => {
      for (const { ticket } of untilStop(context.store.get().entries)) isQueued = (await sweepTicket(context, ticket.key)) || isQueued;
      if (!isBoardStopping()) await sweepUnheldPulls(context);
    });
    if (!swept.ok) log(`the pull requests kept for the queue's tickets could not all be looked at: ${messageOf(swept.error).split("\n", 1)[0]}`);
    return isQueued;
  });
}

/**
 * One ticket's sweep: the step a finished round held back is queued again, and the ticket's pull requests that no finished run's watch reads are read and brought up to date, or handed to a conflict round. Returns whether a round was queued.
 * The reads took time: a run that was stopped, dismissed or settled meanwhile is not brought up to date from the copy this sweep began with.
 * @param context the pool's context
 * @param key the ticket's key
 */
async function sweepTicket(context: PoolContext, key: string): Promise<boolean> {
  restoreStep(context, key);
  const open = await readKeptOpen(context, key);
  if (open === null) return false;
  const latest = find(context.store.get(), key);
  if (!isStillKept(latest)) return false;
  const decided = await mergeKeptOpen({ ctx: context, key, latest, open });
  return startRound(context, key, decided);
}

async function readKeptOpen(context: PoolContext, key: string): Promise<readonly OpenPull[] | null> {
  const entry = find(context.store.get(), key);
  if (entry === undefined || SETTLED.has(entry.trackerState ?? "")) return null;
  const pulls = unwatchedPullsOf(context.store.get(), entry, context.settledPulls);
  if (pulls.length === 0 || !doesLookAtKept(entry)) return null;
  const self = await readSelfLogin(context);
  return self === null ? null : readOpenKept({ ctx: context, entry, pulls, self });
}

async function readSelfLogin(context: PoolContext): Promise<string | null> {
  const self = context.ownLogin.value ?? await context.ownLogin.readOnce(context.codeHost);
  if (self === null) readMissed(context, { key: "own-login kept", service: "github", words: "the GitHub account the workers use could not be read, so no kept pull request's feedback was read", undone: "kept pull requests are not brought up to date" });
  else readAnswered(context, "own-login kept");
  return self;
}

async function mergeKeptOpen({ ctx: context, key, latest, open }: Readonly<KeptMergeInput>): Promise<readonly OpenPull[]> {
  const before = new Map(open.map(({ url }) => [url, context.baseMerges.get(url)]));
  const listings: Promise<void>[] = [];
  for (const pull of open) {
    if (!isStillKept(find(context.store.get(), key))) break;
    await mergeBaseKeepingListing({ ctx: context, entry: latest, pull, listings });
  }
  await Promise.all(listings);
  return decidedRounds(context, open, before);
}

async function mergeBaseKeepingListing({ ctx: context, entry, pull, listings }: Readonly<KeptListingInput>): Promise<void> {
  const listing = await mergeBaseInto(context, entry, pull);
  if (listing !== null) listings.push(listing.settled);
}

function decidedRounds(context: PoolContext, open: readonly OpenPull[], before: ReadonlyMap<string, BaseMerge | undefined>): OpenPull[] {
  return open.filter(({ url, read }) => {
    const now = context.baseMerges.get(url);
    return now !== before.get(url) && now?.step === "round" && now.head === read.head;
  });
}

/**
 * Queue the round for the pull requests this sweep found a real conflict in. The record of those the run could not take a round for is dropped, so the next sweep decides again.
 * A pass of the pool that is filling slots holds the queue's entries from before this await: replacing a queued entry under it would start its old brief as the round.
 * @param context the pool's context
 * @param key the ticket's key
 * @param ready the open pull requests with a real conflict
 */
function startRound(context: PoolContext, key: string, ready: readonly OpenPull[]): boolean {
  if (ready.length === 0) return false;
  const queue = context.store.get();
  const round = context.tickState.busy ? queue : keptPullRound(queue, key, { pulls: ready.map(({ url }) => ({ repo: parsePull(url)?.repo ?? "", url })), feedback: roundFeedback(context, ready), now: context.now(), on: Object.fromEntries(ready.map(({ url }) => [url, { base: context.baseMerges.get(url)?.baseSha ?? null, files: context.baseMerges.get(url)?.files }])) });
  if (round === queue) {
    for (const { url } of ready) context.baseMerges.delete(url);
    return false;
  }
  context.store.set(round);
  return true;
}

/**
 * The round that merges the base into pull requests of the ticket's earlier steps that conflict, ahead of whatever the ticket was queued for. A step stacked on the open pull request below it, queued and never started, has no branch of its own yet: its round works on the lower step's branch; one that has run or started holds its own branch in its worktree. PURE.
 * A queued entry is replaced by a review round over `pulls`, and itself stashed as the round's `afterRound`; a finished one is replaced by a review round over its own open pull requests and `pulls`. The round counts as
 * not one of the board's own, unless its base has not moved since the last conflict round on a pull request, and logs a `round` of cause `conflict`. The queue as it was when the run cannot take one: it is gone, it holds a workspace, it is a round already, or its base did not move and the board's rounds are used up.
 * @param queue the queue to change
 * @param key the ticket's key
 * @param given the conflicting pull requests the round answers, the lines it is asked with, the time it is queued, and the base and files of each
 * @param given.pulls the conflicting pull requests the round answers
 * @param given.feedback the lines the round is asked with
 * @param given.now the time the round is queued
 * @param given.on the base and the files of each conflicting pull request, as the listing found them
 */
export function keptPullRound(queue: Queue, key: string, given: Readonly<KeptRoundInput>): Queue {
  const { pulls, feedback, now, on } = given;
  const entry = find(queue, key);
  if (entry === undefined || !doesTakeRound(entry) || !isConflictRoundLeft(entry, on)) return queue;
  const { stepBase } = entry;
  const below = stepBase !== undefined && entry.phase === "queued" && stepBase.started !== true && pulls.some(({ url }) => url === stepBase.url);
  const review = [...(entry.phase === "finished" ? openPulls(entry) : []), ...pulls].filter(({ url }, at, all) => all.findIndex((pull) => pull.url === url) === at);
  const made: Entry = { ...reviewRound(entry, review, now), feedback: conflictRoundFeedback(queue, entry, { on, feedback }), ...conflictFields(entry, on), ...((entry.phase === "queued") && { afterRound: entry }) };
  const round = below ? onStepBelow(made, stepBase) : made;
  const queued = { ...queue, entries: [...queue.entries.filter((candidate) => candidate.ticket.key !== key), round] };
  return logEvent(queued, key, { at: now, body: { kind: "round", cause: "conflict", reason: shortReason(round.feedback ?? feedback) } });
}

/**
 * The lines of the round for conflicting pull requests whose merge found a real conflict: each one's conflict line, then the files and the command.
 * @param context the pool's context
 * @param ready the open pull requests with a real conflict
 */
function roundFeedback(context: PoolContext, ready: readonly OpenPull[]): string {
  return ready.flatMap(({ url, read }) => [conflictLine(url, read.base), ...baseMergeLines(read.base, context.baseMerges.get(url)?.files ?? null)]).join("\n");
}

/**
 * What the board does about one open pull request of `entry`'s ticket that conflicts with its base or is behind it. Answers once the update was asked and its outcome recorded ({@link BaseMerge}), so the caller's pass sees the record: null when no files are to be listed, and otherwise the listing of a real conflict's files, which
 * settles once the record says what is decided, and which the caller answers by deciding the round again.
 *
 * It does nothing for a pull request that is not open, one the host does not say the head of, one in the merge queue, one of a run stacked in its repository (its restack keeps it current), one whose card says what its restack could not do (a hand-made stack's member is asked about once), a host that cannot update a branch, and a pull
 * request it has done its part for at this head. A run that holds a workspace is not pushed to: the pull request is recorded as waiting, once, and answered when the run ends. A pull request that is behind is updated the same way before the merge queue takes it. Otherwise the host merges the base in: `updated` is recorded and the
 * armed auto-merge carries on from the new head; `conflict` starts the listing of the files; `up-to-date` means the read was stale and records nothing, so the next head is looked at; a refusal is said once and asked again on the next sweep.
 * The run's own pull request is answered by the watch (a parked run is woken on a conflict), so only another pull request of the ticket waits on the worker.
 * @param context the pool's context
 * @param entry the run
 * @param pull the open pull request and what the board read of it
 */
export async function mergeBaseInto(context: PoolContext, entry: Entry, pull: OpenPull): Promise<ConflictListing | null> {
  const { url, read } = pull;
  const { head } = read;
  const kind = needOf(read);
  const isUpdatable = context.codeHost.updateBranch !== undefined && !shouldSkipStackedOrProblem(entry, url);
  if (kind === null || head === null || !isUpdatable) return null;
  const known = context.baseMerges.get(url);
  const isUnmoved = isAcceptedButUnmoved(context, known, head);
  if (isUnmoved && kind === "merging") return listingOf(context, entry, { url, read: { ...read, head } });
  if (shouldStopBeforeAsk({ ctx: context, entry, pull, kind, head, known, unmoved: isUnmoved })) return null;
  return settleUpdate({ ctx: context, entry, pull, head, known, kind, result: await askUpdate(context, url, head) });
}

function shouldStopBeforeAsk({ ctx: context, entry, pull, kind, head, known, unmoved }: Readonly<StopBeforeAskInput>): boolean {
  if (!unmoved && wasTriedAt({ known, head, entry, url: pull.url, now: context.now() })) return true;
  if (isBehindOnRed(kind, entry.checkHeads?.[pull.url], head)) return true;
  if (!hasWorkspace(entry)) return false;
  if (!doesOwnPull(entry, pull.url)) remember({ ctx: context, entry, url: pull.url, base: pull.read.base, next: { head, step: "waiting" } });
  return true;
}

/**
 * Whether the pull request `url` is one the base merge skips: one whose repository is not known, the run's own stack base, or one whose restack could not
 * be done, so a person is asked about it once.
 * @param entry the run
 * @param url the pull request's address
 */
function shouldSkipStackedOrProblem(entry: Entry, url: string): boolean {
  const repository = parsePull(url)?.repo;
  return repository === undefined || entry.stackBase?.repo === repository || isRestackProblemNote(entry.retargets?.[url] ?? "");
}

/**
 * Whether the pull request is behind and held red on main at a head that is not this run's, so it is not brought up to date until main is green:
 * merging a branch that is only behind would take the red in.
 * @param kind the step the read needs
 * @param held the check head recorded for the pull request, when there is one
 * @param head its current head
 */
function isBehindOnRed(kind: "merging" | "behind", held: CheckHead | undefined, head: string): boolean {
  return kind === "behind" && held?.step === "not-ours" && held.head === head;
}

/**
 * What the host's answer to the base merge settles to: `updated` records the step and is done, `up-to-date` records nothing (the read was stale and the
 * next head is looked at), `refused` records the refusal and says it once, and `conflict` returns the listing of the files.
 * @param settling what the base merge's answer is settled with
 * @param settling.ctx the pool
 * @param settling.entry the run
 * @param settling.pull its pull request
 * @param settling.pull.url the URL of its pull request
 * @param settling.pull.read the feedback read for it
 * @param settling.head its current head
 * @param settling.known what is recorded of the base merge
 * @param settling.kind the step the base merge needs
 * @param settling.result the host's answer to the update
 */
function settleUpdate({ ctx: context, entry, pull: { url, read }, head, known, kind, result }: BaseMergeSettle): ConflictListing | null {
  switch (result.kind) {
    case "updated": {
      remember({ ctx: context, entry, url, base: read.base, next: { head, step: kind } });
      return null;
    }
    case "up-to-date": { return null;
    }
    case "refused": {
      settleRefusal({ ctx: context, entry, url, head, known, base: read.base, reason: result.reason });
      return null;
    }
    case "conflict": { return listingOf(context, entry, { url, read: { ...read, head } });
    }
  }
}

function settleRefusal({ ctx: context, entry, url, head, known, base, reason }: RefusalInput): void {
  const baseName = base ?? "its base";
  if (!(known?.step === "refused" && known.head === head && known.reason === reason)) log(`${entry.ticket.key}: ${url} could not be brought up to date with ${baseName} (${reason}); the next watch asks again`);
  context.baseMerges.set(url, { head, step: "refused", reason, at: known?.step === "refused" && known.head === head ? known.at : context.now() });
}

/**
 * What an open pull request needs of its base, as the step the board records for it: `merging` for a conflict, `behind` for a branch that only lags. Null for one that needs neither, one that is not open, one the host does not say the head of, and one in the merge queue. PURE.
 * @param read the pull request's feedback as the host reports it
 */
export function needOf(read: PullFeedback): "merging" | "behind" | null {
  if (read.state !== "open" || read.head === null || read.queue?.queued === true) return null;
  if (read.conflicting) return "merging";
  return read.behind === true ? "behind" : null;
}

/**
 * Whether the board's merge of the base (or a refusal of it) has stood at the head the pull request is still read at for longer than {@link MERGE_GRACE_MS}: the host accepted the merge and never made it. PURE over the clock.
 * @param context the pool's context, with its clock
 * @param known what is recorded of the base merge
 * @param head the head the pull request is read at
 */
function isAcceptedButUnmoved(context: PoolContext, known: BaseMerge | undefined, head: string): boolean {
  const waited = context.now() - (known?.at ?? context.now());
  return known?.head === head && ["merging", "refused", "behind"].includes(known.step) && waited >= MERGE_GRACE_MS;
}

/**
 * Remember `next` for the pull request, and say it on the run's card and in the log when it is a step the board takes and it is new for the head (the card reads each step once for a head).
 * @param given the pool, the run, the pull request, the branch it merges into and the base merge to record
 * @param given.ctx the pool's context
 * @param given.entry the run
 * @param given.url the pull request's address
 * @param given.base the branch the pull request merges into, or null
 * @param given.next the base merge to record
 */
function remember({ ctx: context, entry, url, base, next }: Readonly<RememberInput>): void {
  const before = context.baseMerges.get(url);
  context.baseMerges.set(url, { ...next, at: next.at ?? context.now() });
  const { step } = next;
  const isNothingNew = !LOGGED.has(step) || (before?.head === next.head && before.step === step);
  if (isNothingNew) return;
  const logged = step as BaseMergeStep;
  log(`${entry.ticket.key}: ${baseMergeWords(url, base, logged)}`);
  update(context, (queue) => logEvent(queue, entry.ticket.key, { at: context.now(), body: { kind: "base-merge", url, base, step: logged } }));
}

/**
 * {@link listThenDecide}, boxed: null when the conflict was decided at once.
 * @param context the pool's context
 * @param entry the run
 * @param pull the conflicting pull request, at its head
 */
function listingOf(context: PoolContext, entry: Entry, pull: HeadedPull): ConflictListing | null {
  const settled = listThenDecide(context, entry, pull);
  return settled === null ? null : { settled: underWay(context, `${entry.ticket.key}: the settling of a base merge of ${pull.url}`, settled) };
}

/**
 * Read the files of the conflict the host reported at `head`, then decide ({@link decideRound}). The record says `listing` meanwhile, so no sweep acts on the pull request, and no conflict line is given for it, until the files are known.
 * With no clone to list them in there is nothing to wait for: it is decided at once, and null is returned.
 * @param context the pool's context
 * @param entry the run
 * @param pull the conflicting pull request, at its head
 */
function listThenDecide(context: PoolContext, entry: Entry, pull: HeadedPull): Promise<void> | null {
  const { url, read } = pull;
  const place = listingPlace(context, url, read.base);
  if (place === null) {
    decideRound({ ctx: context, entry, pull, listing: {} });
    return null;
  }
  context.baseMerges.set(url, { head: read.head, step: "listing" });
  return decideAfterListing({ context, entry, pull, place });
}

/**
 * Waits for the files of the conflict at `given.pull`, listed in `given.place` (or until the listing runs out of time), then decides it ({@link decideRound}).
 * @param given the pool's context, the run, the conflicting pull request and where its files are listed
 * @param given.context the pool's context
 * @param given.entry the run
 * @param given.pull the conflicting pull request, at its head
 * @param given.place where the files are listed
 */
async function decideAfterListing({ context, entry, pull, place }: Readonly<DecideAfterListingInput>): Promise<void> {
  const files = await listedWithin(context.listingMs, conflictFilesOf(context, place, pull.read.head));
  decideRound({ ctx: context, entry, pull, listing: files });
}

/**
 * A real conflict's decision, once its files are known (or known to be unlistable): a round when the run has one left, and the cap otherwise. A finished run's own pull request that the board starts no round for, since the run is a person's (a run handed
 * back is not woken for a conflict, {@link doesResumeOnConflict}), is `held`: its card says the conflict, and its Respond carries it.
 * @param given the run, the conflicting pull request at its head, and the listing of its conflict's files
 * @param given.ctx the pool's context
 * @param given.entry the run
 * @param given.pull the conflicting pull request, at its head
 * @param given.listing the files the conflict touches, absent when they could not be listed, and the commit its base was at, absent when not read
 */
function decideRound({ ctx: context, entry, pull, listing }: Readonly<DecideRoundInput>): void {
  const { url, read } = pull;
  const { files, baseSha } = listing;
  const latest = find(context.store.get(), entry.ticket.key) ?? entry;
  remember({ ctx: context, entry: latest, url, base: read.base, next: { head: read.head, step: conflictStep(latest, url, baseSha), files, baseSha } });
}

/**
 * The step a real conflict on `url` is decided as: `held` for a finished run's own pull request that no worker is woken for, else `round` while the conflict earns one (a conflict round counts toward no cap, except at a base that did not move since the last one) and `capped` once it does not. PURE.
 * @param entry the run
 * @param url the pull request's address
 * @param baseSha the commit its base was at, absent when not read
 */
function conflictStep(entry: Entry, url: string, baseSha?: string): "held" | "round" | "capped" {
  if (doesOwnPull(entry, url) && !doesResumeOnConflict(entry)) return "held";
  return conflictRoundLeft(entry, { [url]: { base: baseSha ?? null } }) ? "round" : "capped";
}

/**
 * Where the files of a conflict can be listed: the clone of the pull request's repository and its number, or null when there is no clone here or the host did not say the base.
 * @param context the pool's context, with its clones
 * @param url the pull request's address
 * @param base the branch the host says the pull request merges into, or null
 */
function listingPlace(context: PoolContext, url: string, base: string | null): ListingPlace | null {
  const pull = parsePull(url);
  const clone = pull === null ? undefined : context.settings.clones[pull.repo];
  return pull === null || clone === undefined || base === null ? null : { clone, repo: pull.repo, number: pull.number, base };
}

/**
 * The files a real conflict touches, from a dry merge of the pull request's head into its base in the repository's clone: `git merge-tree --write-tree --name-only` exits 1 on a conflict and prints the merged tree's id and then the
 * conflicted files. No files when they cannot be listed: a fetch or a merge that failed, or a merge that finds no conflict. Never rejects.
 * @param context the pool's context
 * @param place where the conflict's files are listed
 * @param head the head of the pull request
 */
async function conflictFilesOf(context: PoolContext, place: ListingPlace, head: string): Promise<Listing> {
  const { clone, base } = place;
  try {
    await dryMergeOf(context, place, head);
    return { baseSha: await baseShaOf(context, clone, base) };
  } catch (error) {
    return unlistedConflict(context, place, error);
  }
}

async function dryMergeOf(context: PoolContext, place: ListingPlace, head: string): Promise<void> {
  const { clone, number, base } = place;
  await context.git(clone, ["fetch", "--quiet", "origin", base, `pull/${number}/head`]);
  await context.git(clone, ["merge-tree", "--write-tree", "--name-only", "--no-messages", `origin/${base}`, head]);
}

async function unlistedConflict(context: PoolContext, place: ListingPlace, error: unknown): Promise<Listing> {
  const { clone, repo, number, base } = place;
  const { code, stdout } = error as ExecFailure;
  if (code !== 1 || typeof stdout !== "string") {
    log(`${repo} #${number}: the files its conflict touches could not be listed (${messageOf(error).split("\n", 1)[0]})`);
    return {};
  }
  const files = stdout.split("\n").slice(1).map((line) => line.trim()).filter((line) => line !== "");
  return { files: files.length === 0 ? undefined : files, baseSha: await baseShaOf(context, clone, base) };
}

async function baseShaOf(context: PoolContext, clone: string, base: string): Promise<string | undefined> {
  try {
    const out = await context.git(clone, ["rev-parse", `origin/${base}`]);
    return typeof out === "string" ? out.trim() || undefined : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether the board has done what it does for `head` already: a try that made a decision (an update, a real conflict), a wait for a worker that still holds the branch is not one, nor is a refusal, the cap is while no round is left, and a conflict held for a person is while the run stays one no worker is woken for.
 * A conflict held for a person is decided again once the run is one the board answers (a Respond, an approval): the round then names the files and the merge command.
 * A conflict held for the cap is read again once it is old enough for the base to have moved, as a merge the host accepted is: a base that moved earns a round.
 * @param given the base merge's record and the pull request's head, run, address and the time now
 * @param given.known what is recorded of the base merge
 * @param given.head the head the pull request is read at
 * @param given.entry the run
 * @param given.url the pull request's address
 * @param given.now the time now
 */
function wasTriedAt({ known, head, entry, url, now }: Readonly<WasTriedInput>): boolean {
  if (known === undefined || known.head !== head || ["waiting", "refused"].includes(known.step)) return false;
  if (known.step === "held") return !doesResumeOnConflict(entry);
  if (known.step !== "capped") return true;
  return !isConflictRoundLeft(entry, { [url]: { base: known.baseSha ?? null } }) && now - (known.at ?? now) < MERGE_GRACE_MS;
}

/**
 * What a sweep of one ticket's kept pull requests reads: the open ones, and whether any could not be read. A pull request found merged or closed is remembered as settled.
 * @param given the pool, the run, its kept pull requests and the login the workers use
 * @param given.ctx the pool's context
 * @param given.entry the run
 * @param given.pulls the ticket's kept pull requests
 * @param given.self the login the workers use on GitHub
 */
async function readOpenKept({ ctx: context, entry, pulls, self }: Readonly<ReadOpenKeptInput>): Promise<readonly OpenPull[]> {
  const reads = await readEach(pulls, async ({ url }) => ({ url, read: await readFeedbackOf(context, url, self) }));
  const unread = reads.filter(({ read }) => read === null).map(({ url }) => url);
  if (unread.length === 0) readAnswered(context, `kept-feedback ${entry.ticket.key}`);
  else readMissed(context, { key: `kept-feedback ${entry.ticket.key}`, service: "github", words: `${entry.ticket.key}: the feedback on ${unread.join(", ")} could not be read, so it was not checked; the next watch asks again`, undone: "kept pull requests are not brought up to date" });
  const readable = reads.filter((pull): pull is OpenPull => pull.read !== null);
  for (const { url, read } of readable) if (read.state !== "open") context.settledPulls.add(url);
  return readable.filter(({ read }) => read.state === "open");
}
