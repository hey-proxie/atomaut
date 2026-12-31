// @ts-check
import { attemptAsync } from "../../lib/attempt.ts";
import type { NamingPull } from "../../plugins/contracts/code-host/pull-reads.types.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { parsePull } from "../board-view/pull-url.ts";
import { pullsOf } from "../board-view/view-types-and-filters.ts";
import { isReleasable, namedBlockers } from "../board-view/waits/blocker-cleared.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { close } from "../pool-settle/run-end.ts";
import { ticketPullsOf } from "../pull-reading/opened-pulls.ts";
import { mergedPullUrls } from "../queue/merge/queue-declarations.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { replace, SETTLED } from "../queue/queue-entries-and-outcomes.ts";
import { hasLogEvent, logEvent } from "../queue/run-log.ts";
import type { NamingRead, ReviewPull } from "./pool-blocker-cleared.types.ts";

/**
 * Record the pull requests a finished `needs-human` run that holds none names in its reason, as the pull requests it is about (its `review` pull requests, which `settledByPulls`, the declaration read, the next step and the
 * completion all read), once all of them have merged or closed with one merged (`namedBlockers`). `read` is what the tracker says now, and each run's earlier read is still in its `pullStates`, so this runs between the
 * tracker's answer and the record of it. A run that holds a pull request, or names none, is left as it is. The tracker refresh calls it right after it reads the pull requests' states.
 * @param context the pool
 * @param read the states the tracker reads now, by ticket key and then by pull request address
 */
export function adoptNamedBlockers(context: PoolContext, read: ReadonlyMap<string, Readonly<Record<string, string>>>): void {
  const { store } = context;
  for (const entry of store.get().entries) adoptNamedBlockersOf(context, entry, read);
}

/**
 * Record the named pull requests of one run as its review pull requests, if its reason names any.
 * @param context the pool
 * @param entry the run whose reason is read
 * @param read the states the tracker reads now, by ticket key and then by pull request address
 */
function adoptNamedBlockersOf(context: PoolContext, entry: Entry, read: ReadonlyMap<string, Readonly<Record<string, string>>>): void {
  const urls = namedBlockers(entry, read.get(entry.ticket.key) ?? {});
  if (urls.length === 0) return;
  const review = namedReviewPulls(urls);
  update(context, (queue) => replace(queue, entry.ticket.key, (found) => ({ ...found, review })));
  log(`${entry.ticket.key}: ${urls.map(pullLabel).join(", ")}, named in its reason, ${urls.length === 1 ? "has" : "have"} merged or closed`);
}

/**
 * The repository and address of each named pull request whose address parses.
 * @param urls the pull requests' addresses
 */
function namedReviewPulls(urls: readonly string[]): ReviewPull[] {
  return urls.flatMap((url) => {
    const pull = parsePull(url);
    return pull === null ? [] : { repo: pull.repo, url };
  });
}

/** How long a key is left unasked after the code host was asked which pull requests name it: the search is rate-limited, and a run waits on a person's pull request for hours. */
const NAMING_READ_MS = 10 * 60_000;

/**
 * Whether the pull request at `url` has merged or closed in the record `states`. PURE.
 * @param states the pull request states recorded on a run, by address
 * @param url the pull request's address
 */
const isEnded = (states: Entry["pullStates"], url: string): boolean => states?.[url] === "merged" || states?.[url] === "closed";

/** The outcomes of a finished run whose pull requests the code host is asked for: a person's answer is awaited, or the run stopped without saying, and its merged pull requests release either. */
const LOOKED_UP = new Set(["needs-human", "no-outcome"]);

/**
 * Whether `entry` is a run to look for a pull request for: finished on a `needs-human` or with no outcome, for a ticket the tracker has not settled, that holds no pull request (a person who pushed the branch and opened the pull request
 * with the run's own body, "Closes KEY", is the case: the run never opened it, so nothing ties it to the run), or holds one that is still open, whose merge the tracker may never link (a repository that moved). PURE.
 * @param entry the run to ask about
 */
const isLookingForPulls = (entry: Entry): boolean => entry.phase === "finished" && LOOKED_UP.has(entry.outcome?.kind ?? "") && !SETTLED.has(entry.trackerState ?? "")
  && (pullsOf(entry).length === 0 || pullsOf(entry).some(({ url }) => !isEnded(entry.pullStates, url)));

/**
 * Adopt, for each finished `needs-human` or `no-outcome` run that holds no pull request, the pull requests its code host says have a `Closes` or `Refs` line naming its ticket (`ticketPullsOf`), as the run's `review` pull requests, with the
 * states the host read of them in its `pullStates`: the tracker may not link them (a repository that moved), and `settledByPulls`, the next step and the completion read them from there. A run that holds a pull request still open has the
 * state the host reads of it recorded the same way, so its merge is seen without the tracker. `context` is the pool. Runs after `recordPullStates`, which replaces `pullStates`.
 * @param context the pool
 */
export async function adoptNamingPulls(context: PoolContext): Promise<void> {
  const looking = context.store.get().entries.filter(isLookingForPulls);
  for (const entry of looking) await readNaming(context, entry);
}

/**
 * Ask the code host for `entry`'s ticket's pull requests, if {@link NAMING_READ_MS} has passed since `context` last did, and record what it says.
 * @param context the pool
 * @param entry the run whose ticket's pull requests are asked for
 */
async function readNaming(context: PoolContext, entry: Entry): Promise<void> {
  const { key } = entry.ticket;
  if (!canTakeTurn(context, key)) return;
  const read: NamingRead = { key, pulls: await ownPullsNaming(context, entry), now: context.now() };
  if (pullsOf(entry).length === 0) adopt(context, read);
  else recordHeldStates(context, entry, read);
}

/**
 * Whether `context` may ask the code host about `key` now, and, when it may, the time it did: the next ask is {@link NAMING_READ_MS} on.
 * @param context the pool
 * @param key the ticket key asked about
 */
function canTakeTurn(context: PoolContext, key: string): boolean {
  const last = context.namingReads.get(key);
  if (last !== undefined && context.now() - last < NAMING_READ_MS) return false;
  context.namingReads.set(key, context.now());
  return true;
}

/**
 * The pull requests the host says are `entry`'s ticket's (`ticketPullsOf`) that are this run's: not one of a plan step already merged, the step this run is stacked on, or one the log saw merge before this run started, which are an
 * earlier run's work, and not one closed unmerged, which is no work of the run (`runPullUrls`). `context` is the pool. None when the host cannot be asked.
 * @param context the pool
 * @param entry the run whose pull requests are asked for
 */
async function ownPullsNaming(context: PoolContext, entry: Entry): Promise<readonly NamingPull[]> {
  const found = await ticketPullsOf(context, entry.ticket.key);
  const steps = new Set([...(entry.steps ?? []).flatMap(({ prs }) => prs), ...(entry.stepBase === undefined ? [] : [entry.stepBase.url])]);
  const queue = context.store.get();
  return found.filter(({ url, state }) => state !== "closed" && !steps.has(url) && !hasLogEvent(queue, entry.ticket.key, (event) => event.kind === "merged" && event.url === url && event.at < (entry.startedAt ?? 0)));
}

/**
 * Record the pull requests of `read` as the pull requests of its run, with their states, and say so. The run's `review` names a repository by its name alone, as {@link adoptNamedBlockers} records it. A run that was given a pull request
 * while the host was asked keeps it, and one queued again or ended differently meanwhile is left as it is then. `context` is the pool.
 * @param context the pool
 * @param read the host's pull requests of the run's ticket, with the time of the read
 */
function adopt(context: PoolContext, read: NamingRead): void {
  const { key, pulls } = read;
  if (pulls.length === 0) return;
  const review = pulls.map(({ repo, url }) => ({ repo: parsePull(url)?.repo ?? repo, url }));
  const adopted = (entry: Entry): Entry => (isLookingForPulls(entry) && pullsOf(entry).length === 0 ? { ...entry, review, pullStates: { ...entry.pullStates, ...stateRecord(pulls) } } : entry);
  update(context, (queue) => withMergedLogged(replace(queue, key, adopted), read));
  log(`${key}: ${pulls.map(({ url }) => pullLabel(url)).join(", ")}, found on the code host, naming it with Closes/Refs, adopted`);
}

/**
 * Record the state `read` has of each pull request `entry` holds that has not ended, which the tracker may not link: a state the tracker read as merged or closed stands. A pull request `entry` does not hold is left out. `context` is the pool.
 * @param context the pool
 * @param entry the run whose held pull requests are recorded
 * @param read the host's pull requests of the run's ticket, with the time of the read
 */
function recordHeldStates(context: PoolContext, entry: Entry, read: NamingRead): void {
  const held = new Set(pullsOf(entry).map(({ url }) => url).filter((url) => !isEnded(entry.pullStates, url)));
  const heldRead = { ...read, pulls: read.pulls.filter(({ url }) => held.has(url)) };
  if (heldRead.pulls.length === 0) return;
  update(context, (queue) => withMergedLogged(replace(queue, read.key, (current) => ({ ...current, pullStates: { ...current.pullStates, ...stateRecord(heldRead.pulls) } })), heldRead));
}

/**
 * The states of `pulls`, by address. PURE.
 * @param pulls the pull requests, each with its state
 */
const stateRecord = (pulls: readonly NamingPull[]): Record<string, NamingPull["state"]> => Object.fromEntries(pulls.map(({ url, state }) => [url, state]));

/**
 * `queue` with a `merged` event logged for each pull request of `read` that merged and the log has not seen merge, as `recordPullStates` does for the tracker's reads. PURE.
 * @param queue the queue to log into
 * @param read the host's pull requests of the run's ticket, with the time of the read
 */
function withMergedLogged(queue: Queue, read: NamingRead): Queue {
  const unlogged = read.pulls.filter(({ state, url }) => state === "merged" && !hasLogEvent(queue, read.key, (event) => event.kind === "merged" && event.url === url));
  let logged = queue;
  for (const { url } of unlogged) logged = logEvent(logged, read.key, { at: read.now, body: { kind: "merged", url } });
  return logged;
}

/**
 * Close the workspace of each parked `needs-human` run, or run that stopped without an outcome, whose pull requests all merged (`isReleasable`), so the sweeps after this one queue its next step or complete its ticket.
 * Herdr refusing the close is logged and leaves the run parked, and the next sweep asks again.
 * A parked run is skipped by the next-step and plan-count sweeps, so a merge left in it was never followed by the next step, and this runs ahead of those sweeps. A run that stopped without an outcome asked nothing, so no blocker cleared.
 * @param context the pool
 */
export async function releaseMergedBlockers(context: PoolContext): Promise<void> {
  const releasable = context.store.get().entries.filter(isReleasable);
  for (const entry of releasable) await releaseBlocker(context, entry);
}

/**
 * Close the workspace of one releasable run, and log that its pull requests merged.
 * @param context the pool
 * @param entry the parked run whose pull requests all merged
 */
async function releaseBlocker(context: PoolContext, entry: Entry): Promise<void> {
  const key = entry.ticket.key;
  const merged = `${entry.outcome?.kind === "needs-human" ? "the blocker cleared: " : ""}${mergedPullUrls(entry).map(pullLabel).join(", ")} merged`;
  const closed = await attemptAsync(() => close(context, key));
  if (closed.ok) log(`${key}: ${merged}; its workspace was closed`);
  else log(`${key}: ${merged}, but its workspace could not be closed, and is tried again at the next refresh: ${messageOf(closed.error)}`);
}
