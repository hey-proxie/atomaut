// @ts-check
/**
 * Like the rest of `board-view/`, it is sent to the browser as one script with its relative imports dropped.
 */
import type { HeldClaim } from "../../plan-claims/path-claims.types.ts";
import { parsePull } from "../pull-url.ts";
import { openPulls, type ViewEntry } from "../view-types-and-filters.ts";
import { repositoryOf, waitersOn } from "../waits-on.ts";
import { blockingHits } from "./blocking-hits.ts";
import type { Claim, HitQuery, HolderTest, MeetingQuery, OverlapHit, Overlapping,OverlapWait } from "./overlap-hold.types.ts";
import { claimOf, holderClaimOf, isEmpty, isLive, reposOf } from "./overlap-hold/claims.ts";
import { repositoryPath } from "./overlap-hold/counted-paths.ts";
import { holdingRunsOf, isCompeting, isHolding, isSequenced } from "./overlap-hold/holding-runs.ts";
import { doesPathsOverlap, overlapsBetween, sharedPaths } from "./overlap-hold/path-overlap.ts";
import { rememberedBy } from "./overlap-hold/remembered.ts";
import { isSmallReviewOverlap } from "./small-review-overlap.ts";

/** The number of the first open pull request of `holder`, or null when it has none. PURE. */
const firstPullOf = (holder: ViewEntry): string | null => parsePull(openPulls(holder)[0]?.url ?? "")?.number ?? null;

/**
 * Every run a queued run's claim overlaps (A11-374), in queue order, with how: a run that holds its footprint ({@link isHolding}) and shares a path or a repository-wide claim with it ({@link overlapWith}), and a finished run whose open pull request's
 * files are not read yet (`pullFiles` unset) and lies in a repository the claim names, since the files it may change are unknown, so they may share one (A11-125). A run is not one that the queued run's ticket is sequenced with
 * on purpose, or that waits on it through a declared wait ({@link waitsOnTicketOf}). None of them when all they share is one file of pull requests in review ({@link isSmallReviewOverlap}, HEY-297). PURE.
 * Worked out once for each list and run, so the many readers of one pass ask it for the price of one.
 * @param entry the queued run
 * @param entries the queue
 */
export const overlapHits = (entry: ViewEntry, entries: readonly ViewEntry[]): readonly OverlapHit[] => hitsByRun(entries)(entry);

const hitsByRun = rememberedBy((entries: readonly ViewEntry[]) => rememberedBy((entry: ViewEntry): readonly OverlapHit[] => hitsFor(entry, entries, waitsOnTicketOf(entry, entries))));

/**
 * The question whether a holder waits on a queued run's ticket through more than a blocker of its own: a ticket its idle worker declared a wait on, or one reached through the tickets those wait on ({@link waitersOn},
 * A11-272). A run parked on a wait would otherwise hold its files against the very ticket it waits for. The board is walked once, and only when a path is found shared. PURE.
 * @param entry the queued run
 * @param entries the queue
 */
function waitsOnTicketOf(entry: ViewEntry, entries: readonly ViewEntry[]): HolderTest {
  let waiters: ReadonlySet<string> | null = null;
  return (holder) => (waiters ??= waitersOn(entry.ticket.key, entries)).has(holder.ticket.key);
}

/**
 * The same runs without the exemption for a holder that waits on the queued run's ticket: the hold the wait cycles look for (see {@link overlapHolders}). PURE.
 * @param entry the queued run
 * @param entries the queue
 */
const rawOverlapHits = (entry: ViewEntry, entries: readonly ViewEntry[]): OverlapHit[] => hitsFor(entry, entries, () => false);

/**
 * The runs a queued run's claim overlaps, except those `isWaitingOnIt` says wait on its ticket. A run whose files are unread comes after those that share one: the wait names a shared file first. A run that claims its whole repository names no file for it to share, so it waits for no read.
 * @param entry the queued run
 * @param entries the queue
 * @param isWaitingOnIt whether a holder waits on the queued run's ticket
 */
function hitsFor(entry: ViewEntry, entries: readonly ViewEntry[], isWaitingOnIt: HolderTest): OverlapHit[] {
  const mine = claimOf(entry);
  if (isEmpty(mine)) return [];
  const query: HitQuery = { entry, mine, entries, isWaitingOnIt };
  const sharing = sharingHits(query);
  const hits = [...sharing, ...unreadHits(query, sharing)];
  return isSmallReviewOverlap(hits) ? [] : hits;
}

function sharingHits(query: HitQuery): OverlapHit[] {
  const { entry, mine, entries, isWaitingOnIt } = query;
  return holdingRunsOf(entries).flatMap((other): OverlapHit[] => {
    const found = isCompeting(entry, other) ? overlapWith(entry, mine, other) : null;
    return found === null || isWaitingOnIt(other) ? [] : [{ holder: other, ...found }];
  });
}

function unreadHits(query: HitQuery, sharing: readonly OverlapHit[]): OverlapHit[] {
  const { entry, mine, entries, isWaitingOnIt } = query;
  const repos = reposOf(mine);
  return holdingRunsOf(entries).flatMap((other): OverlapHit[] => {
    const found = mine.repoWide === null && isCompeting(entry, other) && sharing.every(({ holder }) => holder !== other) ? unreadWith(other, repos) : null;
    return found === null || isWaitingOnIt(other) ? [] : [{ holder: other, ...found }];
  });
}

/**
 * How `holder`'s claim overlaps `mine` (A11-374), or null when it does not. Two path claims overlap in the paths they share; a repository-wide claim on either side overlaps any claim in that repository (and the repository-wide claim of the
 * same one), and shares no narrower path to name. A run that names no file overlaps the runs at work in its repository and the runs that name none themselves, not every pull request open in it: what those change cannot be compared with files it has not named.
 * @param entry the queued run
 * @param mine the queued run's claim
 * @param holder the run whose claim is compared with it
 */
function overlapWith(entry: ViewEntry, mine: Claim, holder: ViewEntry): Overlapping | null {
  const theirs = holderClaimOf(holder);
  const repositoryWide = mine.repoWide ?? theirs.repoWide;
  if (repositoryWide !== null) return isMeetingInRepository({ mine, theirs, holder, repoWide: repositoryWide }) ? { repo: repositoryWide, shared: [], wait: { key: holder.ticket.key, pull: firstPullOf(holder), path: null, overlaps: [], repoWide: repositoryWide } } : null;
  const path = mine.paths.find((own) => theirs.paths.some((held) => doesPathsOverlap(own, held)));
  if (path === undefined) return null;
  const overlaps = overlapsBetween(mine.paths, theirs.paths, { waiting: entry.ticket.key, holder: holder.ticket.key });
  return { repo: repositoryPath(path)[0], shared: sharedPaths(mine.paths, theirs.paths), wait: { key: holder.ticket.key, pull: firstPullOf(holder), path: repositoryPath(path)[1], overlaps } };
}

function isMeetingInRepository(query: MeetingQuery): boolean {
  const { mine, theirs, holder, repoWide } = query;
  const isTouchingRepository = (claim: Claim): boolean => claim.repoWide === repoWide || claim.paths.some((path) => repositoryPath(path)[0] === repoWide);
  const isMeets = mine.repoWide === null || theirs.repoWide !== null || isLive(holder);
  return isMeets && isTouchingRepository(mine) && isTouchingRepository(theirs);
}

/** How a finished run's open pull request that has no files read yet holds a repository one of the repositories `repos` names: it holds it alone, and no path of it is named. Null when `holder` is no such run. PURE. */
function unreadWith(holder: ViewEntry, repos: ReadonlySet<string>): Overlapping | null {
  if (holder.phase !== "finished" || holder.pullFiles !== undefined) return null;
  const pull = openPulls(holder).find(({ repo }) => repo !== undefined && repos.has(repo));
  return pull === undefined ? null : { repo: pull.repo ?? "", shared: [], wait: { key: holder.ticket.key, pull: parsePull(pull.url)?.number ?? null, path: null, overlaps: [] } };
}

/**
 * Why a queued run waits, for a file or a repository it shares with a run already held in it (see {@link isHolding}), or null when it waits on none. A run is not held by one of whose blockers it is or that is one of its blockers, since those
 * are sequenced on purpose (`waitsOn`, `stackedOn`). Tickets planned together are worked as separate runs, and are held against each other like any others. A review round, a conflict round and a planning run are never held.
 * What a run claims is {@link claimOf}: its plan's paths, else its open pull requests' files, else its ticket's Region, else its whole repository; a run with no repository known claims nothing.
 * OVERLAP MEANS STACK, NOT WAIT (A11-374): a run that overlaps a run it can stack on ({@link overlapStackOf}) waits for none, and starts at once on the most recently updated one's branch. It waits only while no run it overlaps has a branch to
 * build on, and then `unpushed` says so. A held run whose open pull request's files are not read yet holds its repository's paths, since they may share one (A11-125). The first run that overlaps holds it, and every path the two share is
 * named in `overlaps` (A11-212). `entries` is the whole queue, or the queue with the runs a pass has just chosen counted as starting, so a batch of starts keeps to one another. PURE.
 * The run waits for a branch to push only where it is recorded as stacked on that run (HEY-184): the board starts no new stack, so any other run waits for the run it overlaps to merge. The queue (`queue.ts`) starts a run only when `overlapWait` finds none.
 * @param entry the queued run
 * @param entries the queue, or the queue with the runs a pass has just chosen counted as starting
 */
export function overlapWait(entry: ViewEntry, entries: readonly ViewEntry[]): OverlapWait | null {
  const [first] = blockingHits(entry, overlapHits(entry, entries));
  if (first === undefined) return null;
  const isPushable = entry.overlapStack?.key === first.holder.ticket.key && repositoryOf(entry) === first.repo && first.holder.ticket.branch !== undefined;
  return isPushable ? { ...first.wait, unpushed: true } : first.wait;
}

/**
 * The keys of every run whose footprint a queued run contests, whether or not that run waits on the queued run's ticket (A11-272): the hold {@link overlapWait} would find without its exemption for a holder that waits
 * on the ticket, and every such holder, not the first. The wait cycles read this (`wait-cycles.ts`): with the exemption, the hold that makes a run and the ticket it waits on wait on each other is gone, and the cycle
 * with it. A run held only because a pull request's files are not read yet is not counted: that is a hold on a finished run, which waits on nothing. PURE.
 * @param entry the queued run
 * @param entries the queue
 */
export function overlapHolders(entry: ViewEntry, entries: readonly ViewEntry[]): string[] {
  const shared = rawOverlapHits(entry, entries).filter(({ wait }) => wait.path !== null || wait.repoWide !== undefined);
  return blockingHits(entry, shared).map(({ holder }) => holder.ticket.key);
}

/**
 * The paths every other queued or running ticket holds, as a planner is shown them (A11-212): for each run that holds its footprint (`running`, or `open pull request`) that footprint, and for each queued run that
 * contests paths the ones it contests (`queued`). A run is left out when it is one of `selves` or sequenced on purpose with one of them (its blockers, and the runs it blocks, see {@link isSequenced}), and so is a run that holds
 * nothing. `selves` is the ticket being planned, or every ticket of the batch being planned. PURE.
 * @param entries the queue's runs
 * @param selves the tickets being planned
 */
export function heldClaims(entries: readonly ViewEntry[], selves: readonly ViewEntry[]): HeldClaim[] {
  const keys = new Set(selves.map(({ ticket }) => ticket.key));
  return entries.filter((other) => !keys.has(other.ticket.key) && selves.every((self) => !isSequenced(self, other))).flatMap((other) => {
    const paths = isHolding(other) ? holderClaimOf(other).paths : claimOf(other).paths;
    return paths.length === 0 ? [] : { key: other.ticket.key, state: claimState(other), paths };
  });
}

/**
 * Why a run holds paths a planner is shown: it is `running`, it has an `open pull request`, or it is still `queued` and contests them. PURE.
 * @param run the queue entry the planner is shown
 */
function claimState(run: ViewEntry): string {
  if (run.phase === "starting" || run.phase === "running") return "running";
  return isHolding(run) ? "open pull request" : "queued";
}

/**
 * What the board says about a queued run that has paths declared, when a run that holds its repository has a pull request whose list of files was
 * cut short (A11-117): each such pull request, as "A11-98 #12 lists only part of its changed files, so a clash in the rest shows only as a conflict
 * on the pull request". It says what is unknown and does not hold the run, so it is never worded as a wait; null when there is none. PURE.
 * @param entry the queued run
 * @param entries the queue
 */
export function cutListNote(entry: ViewEntry, entries: readonly ViewEntry[]): string | null {
  const mine = claimOf(entry);
  if (isEmpty(mine)) return null;
  const repos = reposOf(mine);
  const notes = entries.filter((other) => isCompeting(entry, other)).flatMap((other) => openPulls(other)
    .filter(({ url, repo }) => repo !== undefined && repos.has(repo) && (other.pullFiles?.[url] ?? []).includes(""))
    .map(({ url }) => `${other.ticket.key} #${parsePull(url)?.number ?? url} lists only part of its changed files, so a clash in the rest shows only as a conflict on the pull request.`));
  return notes.length === 0 ? null : notes.join(" ");
}
