// @ts-check
import { isReleasable, namedBlockers } from "../board-view/blocker-cleared.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { parsePull } from "../board-view/pull-url.ts";
import { pullsOf } from "../board-view/view-types-and-filters.ts";
import { replace, SETTLED, type Entry, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { logEvent, logHas } from "../queue/run-log.ts";
import { ticketPullsOf } from "../pull-reading/opened-pulls.ts";
import { mergedPullUrls } from "../queue/queue-declarations.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { close } from "../pool-settle/pool-settle.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import type { NamingPull } from "../../plugins/contracts/code-host.types.ts";

/**
 * Record the pull requests a finished `needs-human` run that holds none names in its reason, as the pull requests it is about (its `review` pull requests, which `settledByPulls`, the declaration read, the next step and the
 * completion all read), once all of them have merged or closed with one merged (`namedBlockers`). `read` is what the tracker says now, and each run's earlier read is still in its `pullStates`, so this runs between the
 * tracker's answer and the record of it. A run that holds a pull request, or names none, is left as it is. The tracker refresh calls it right after it reads the pull requests' states.
 * @param ctx the pool
 * @param read the states the tracker reads now, by ticket key and then by pull request address
 */
export function adoptNamedBlockers(ctx: PoolContext, read: ReadonlyMap<string, Readonly<Record<string, string>>>): void {
  const { store } = ctx;
  for (const entry of store.get().entries) adoptNamedBlockersOf(ctx, entry, read);
}

/**
 * Record the named pull requests of one run as its review pull requests, if its reason names any.
 * @param ctx the pool
 * @param entry the run whose reason is read
 * @param read the states the tracker reads now, by ticket key and then by pull request address
 */
function adoptNamedBlockersOf(ctx: PoolContext, entry: Entry, read: ReadonlyMap<string, Readonly<Record<string, string>>>): void {
  const urls = namedBlockers(entry, read.get(entry.ticket.key) ?? {});
  if (urls.length === 0) return;
  const review = namedReviewPulls(urls);
  update(ctx, (queue) => replace(queue, entry.ticket.key, (found) => ({ ...found, review })));
  log(`${entry.ticket.key}: ${urls.map(pullLabel).join(", ")}, named in its reason, ${urls.length === 1 ? "has" : "have"} merged or closed`);
}

/**
 * The repository and address of each named pull request whose address parses.
 * @param urls the pull requests' addresses
 */
function namedReviewPulls(urls: readonly string[]): { repo: string; url: string }[] {
  return urls.flatMap((url) => {
    const pull = parsePull(url);
    return pull === null ? [] : [{ repo: pull.repo, url }];
  });
}

/** How long a key is left unasked after the code host was asked which pull requests name it: the search is rate-limited, and a run waits on a person's pull request for hours. */
const NAMING_READ_MS = 10 * 60_000;

/** What the code host read of a run's ticket's pull requests: `key` is the run's, `pulls` the ones found, and `now` the time of the read. */
type NamingRead = Readonly<{ key: string; pulls: readonly NamingPull[]; now: number }>;

/**
 * Whether the pull request at `url` has merged or closed in the record `states`. PURE.
 * @param states the pull request states recorded on a run, by address
 * @param url the pull request's address
 */
const ended = (states: Entry["pullStates"], url: string): boolean => states?.[url] === "merged" || states?.[url] === "closed";

/**
 * Whether `entry` is a run to look for a person's pull request for: finished on a `needs-human`, for a ticket the tracker has not settled, that holds no pull request (a person who pushed the branch and opened the pull request
 * with the run's own body, "Closes KEY", is the case: the run never opened it, so nothing ties it to the run), or holds one that is still open, whose merge the tracker may never link (a repository that moved). PURE.
 * @param entry the run to ask about
 */
const looksForPulls = (entry: Entry): boolean => entry.phase === "finished" && entry.outcome?.kind === "needs-human" && !SETTLED.has(entry.trackerState ?? "")
  && (pullsOf(entry).length === 0 || pullsOf(entry).some(({ url }) => !ended(entry.pullStates, url)));

/**
 * Adopt, for each finished `needs-human` run that holds no pull request, the pull requests its code host says have a `Closes` or `Refs` line naming its ticket (`ticketPullsOf`), as the run's `review` pull requests, with the
 * states the host read of them in its `pullStates`: the tracker may not link them (a repository that moved), and `settledByPulls`, the next step and the completion read them from there. A run that holds a pull request still open has the
 * state the host reads of it recorded the same way, so its merge is seen without the tracker. `ctx` is the pool. Runs after `recordPullStates`, which replaces `pullStates`.
 * @param ctx the pool
 */
export async function adoptNamingPulls(ctx: PoolContext): Promise<void> {
  for (const entry of ctx.store.get().entries.filter(looksForPulls)) await readNaming(ctx, entry);
}

/**
 * Ask the code host for `entry`'s ticket's pull requests, if {@link NAMING_READ_MS} has passed since `ctx` last did, and record what it says.
 * @param ctx the pool
 * @param entry the run whose ticket's pull requests are asked for
 */
async function readNaming(ctx: PoolContext, entry: Entry): Promise<void> {
  const { key } = entry.ticket;
  if (!takeTurn(ctx, key)) return;
  const read: NamingRead = { key, pulls: await ownPullsNaming(ctx, entry), now: ctx.now() };
  if (pullsOf(entry).length === 0) adopt(ctx, read);
  else recordHeldStates(ctx, entry, read);
}

/**
 * Whether `ctx` may ask the code host about `key` now, and, when it may, the time it did: the next ask is {@link NAMING_READ_MS} on.
 * @param ctx the pool
 * @param key the ticket key asked about
 */
function takeTurn(ctx: PoolContext, key: string): boolean {
  const last = ctx.namingReads.get(key);
  if (last !== undefined && ctx.now() - last < NAMING_READ_MS) return false;
  ctx.namingReads.set(key, ctx.now());
  return true;
}

/**
 * The pull requests the host says are `entry`'s ticket's (`ticketPullsOf`) that are this run's: not one of a plan step already merged, the step this run is stacked on, or one the log saw merge before this run started, which are an
 * earlier run's work, and not one closed unmerged, which is no work of the run (`runPullUrls`). `ctx` is the pool. None when the host cannot be asked.
 * @param ctx the pool
 * @param entry the run whose pull requests are asked for
 */
async function ownPullsNaming(ctx: PoolContext, entry: Entry): Promise<readonly NamingPull[]> {
  const found = await ticketPullsOf(ctx, entry.ticket.key);
  const steps = new Set([...(entry.steps ?? []).flatMap(({ prs }) => prs), ...(entry.stepBase === undefined ? [] : [entry.stepBase.url])]);
  const queue = ctx.store.get();
  return found.filter(({ url, state }) => state !== "closed" && !steps.has(url) && !logHas(queue, entry.ticket.key, (event) => event.kind === "merged" && event.url === url && event.at < (entry.startedAt ?? 0)));
}

/**
 * Record the pull requests of `read` as the pull requests of its run, with their states, and say so. The run's `review` names a repository by its name alone, as {@link adoptNamedBlockers} records it. A run that was given a pull request
 * while the host was asked keeps it. `ctx` is the pool.
 * @param ctx the pool
 * @param read the host's pull requests of the run's ticket, with the time of the read
 */
function adopt(ctx: PoolContext, read: NamingRead): void {
  const { key, pulls } = read;
  if (pulls.length === 0) return;
  const review = pulls.map(({ repo, url }) => ({ repo: parsePull(url)?.repo ?? repo, url }));
  const adopted = (entry: Entry): Entry => (pullsOf(entry).length === 0 ? { ...entry, review, pullStates: { ...entry.pullStates, ...stateRecord(pulls) } } : entry);
  update(ctx, (queue) => withMergedLogged(replace(queue, key, adopted), read));
  log(`${key}: ${pulls.map(({ url }) => pullLabel(url)).join(", ")}, opened by a person and naming it with Closes/Refs, adopted`);
}

/**
 * Record the state `read` has of each pull request `entry` holds that has not ended, which the tracker may not link: a state the tracker read as merged or closed stands. A pull request `entry` does not hold is left out. `ctx` is the pool.
 * @param ctx the pool
 * @param entry the run whose held pull requests are recorded
 * @param read the host's pull requests of the run's ticket, with the time of the read
 */
function recordHeldStates(ctx: PoolContext, entry: Entry, read: NamingRead): void {
  const held = new Set(pullsOf(entry).map(({ url }) => url).filter((url) => !ended(entry.pullStates, url)));
  const heldRead = { ...read, pulls: read.pulls.filter(({ url }) => held.has(url)) };
  if (heldRead.pulls.length === 0) return;
  update(ctx, (queue) => withMergedLogged(replace(queue, read.key, (current) => ({ ...current, pullStates: { ...current.pullStates, ...stateRecord(heldRead.pulls) } })), heldRead));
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
const withMergedLogged = (queue: Queue, read: NamingRead): Queue =>
  read.pulls.filter(({ state, url }) => state === "merged" && !logHas(queue, read.key, (event) => event.kind === "merged" && event.url === url))
    .reduce((logged, { url }) => logEvent(logged, read.key, { at: read.now, body: { kind: "merged", url } }), queue);

/**
 * Close the workspace of each parked `needs-human` run, or run that stopped without an outcome, whose pull requests all merged (`isReleasable`), so the sweeps after this one queue its next step or complete its ticket.
 * Herdr refusing the close is logged and leaves the run parked, and the next sweep asks again.
 * A parked run is skipped by the next-step and plan-count sweeps, so a merge left in it was never followed by the next step, and this runs ahead of those sweeps. A run that stopped without an outcome asked nothing, so no blocker cleared.
 * @param ctx the pool
 */
export async function releaseMergedBlockers(ctx: PoolContext): Promise<void> {
  for (const entry of ctx.store.get().entries.filter(isReleasable)) await releaseBlocker(ctx, entry);
}

/**
 * Close the workspace of one releasable run, and log that its pull requests merged.
 * @param ctx the pool
 * @param entry the parked run whose pull requests all merged
 */
async function releaseBlocker(ctx: PoolContext, entry: Entry): Promise<void> {
  const key = entry.ticket.key;
  const merged = `${entry.outcome?.kind === "needs-human" ? "the blocker cleared: " : ""}${mergedPullUrls(entry).map(pullLabel).join(", ")} merged`;
  const closed = await attemptAsync(() => close(ctx, key));
  if (closed.ok) log(`${key}: ${merged}; its workspace was closed`);
  else log(`${key}: ${merged}, but its workspace could not be closed, and is tried again at the next refresh: ${messageOf(closed.error)}`);
}
