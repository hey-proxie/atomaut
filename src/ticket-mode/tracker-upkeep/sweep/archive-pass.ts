// @ts-check
/** One archive pass: the closed tickets old enough and needed by nothing are archived, oldest first, and the pass is recorded and said. */
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import type { ClosedTicket, PullState } from "../../../plugins/contracts/tracker-records.types.ts";
import { hasFeatures } from "../../../plugins/has-features.ts";
import type { Offering } from "../../../plugins/has-features.types.ts";
import type { ChecksFile } from "../../after-merge/checks.ts";
import { afterMergeChecksPath,loadChecks } from "../../after-merge/store.ts";
import { WINDOW_MS } from "../../board-filing/ledger.ts";
import { messageOf } from "../../pool/pool-state.ts";
import type { Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { unsettledKeys } from "../../queue/queue-transitions.ts";
import { loadWatches, reliabilityWatchesPath } from "../../reliability/store.ts";
import { archiveWaits, oldEnough, shortestWait, toArchive } from "../archive-choice.ts";
import type { ArchiveWaits, Split,TrackerUpkeep } from "../index.types.ts";
import { changeUpkeep,loadUpkeep } from "../state.ts";
import type { ArchivingContext, Say } from "../sweep.types.ts";
import { withActive } from "./active-count.ts";
import type { Chosen, ClosedTicketChecks,OldEnough, PassReport, PullTellingContext } from "./archive-pass.types.ts";

/** Whether the tracker of `context` can tell its tickets' pull requests. PURE. */
const doesTellPulls = (context: ArchivingContext): context is PullTellingContext => hasFeatures(context.source, "pullStates");

/**
 * One archive pass of `context`'s board: the closed tickets old enough by the waits the last count puts in force ({@link archiveWaits}), then {@link toArchive}'s choice of them archived one at a time, each said through `say`,
 * and last one line with the pass's count. A pressed tracker is asked for every closed ticket, so the pass can record how many it keeps ({@link Split}). A source that cannot tell its tickets' pull requests archives nothing, since
 * an open one would not be seen. The pass is recorded as run, whatever it archived.
 */
export async function archivePass(context: ArchivingContext, say: Say): Promise<void> {
  const { source, settings: { stateDir: stateDirectory }, now } = context;
  const at = now();
  const count = loadUpkeep(stateDirectory);
  const waits = archiveWaits(count);
  const all = await source.closedTickets(closedBefore(at, waits));
  const closed = oldEnough(all, at, waits);
  changeUpkeep(stateDirectory, (record) => passBegun(record, at));
  const archived = await archiveOld(context, { closed, at, waits }, say);
  const { split } = changeUpkeep(stateDirectory, (record) => passEnded(record, archived, waits.pressed && count.active !== null ? splitOf(count.active, all.length, archived) : undefined));
  if (doesTellPulls(context)) say(passLine({ archived, old: closed.length, count, waits, split }));
}

/** `record` once a pass has read the closed tickets at `at`: it ran, has archived nothing yet, and the mark's ask is answered. PURE. */
const passBegun = (record: TrackerUpkeep, at: number): TrackerUpkeep => ({ ...record, archivedAt: at, lastArchived: 0, ...(record.markPass === "due" && { markPass: "done" as const }) });

/** Up to when a pass at `at` asks for closed tickets under `waits`: all of them of a pressed tracker, else those old enough. PURE. */
const closedBefore = (at: number, waits: ArchiveWaits): number => (waits.pressed ? at : at - shortestWait(waits));

/** `record` once a pass ended: it `archived` that many, and found `split`, which only a pressed tracker has. PURE. */
const passEnded = ({ split: _earlier, ...record }: TrackerUpkeep, archived: number, split: Split | undefined): TrackerUpkeep => ({ ...record, lastArchived: archived, ...(split !== undefined && { split }) });

/** Archive through `context`'s tracker the choice of the closed tickets `old` enough, and answer how many. A tracker that cannot tell their pull requests archives none, which is told to `say`. */
async function archiveOld(context: ArchivingContext, old: OldEnough, say: Say): Promise<number> {
  if (!doesTellPulls(context)) {
    sayUnchecked(old.closed, say);
    return 0;
  }
  return old.closed.length === 0 ? 0 : archiveEach(context, await chosen(context, old), say);
}

/** What a pass found of a tracker that held `active` tickets, `closed` of them closed, and `archived` of those. PURE. */
const splitOf = (active: number, closed: number, archived: number): Split => ({ open: Math.max(0, active - closed), closed, kept: closed - archived });

/** Say through `say` that the `closed` tickets old enough were not archived, when there are any: the tracker cannot say whether their pull requests are open. */
function sayUnchecked(closed: readonly ClosedTicket[], say: Say): void {
  if (closed.length > 0) say(`tracker upkeep: ${closed.length} closed tickets were not archived: the tracker cannot say whether their pull requests are open`);
}
/**
 * The pass's line: how many (`archived`) of the `old` closed tickets old enough it archived, the tracker's last `count` (its `active` and `limit`) with the `waits` it put in force, and the `split` of a pressed tracker. PURE.
 */
function passLine({ archived, old, count: { active, limit }, waits, split }: PassReport): string {
  const counted = active === null || limit === null ? "the tracker has not been counted" : `the tracker held ${active} of ${limit}`;
  const wait = waits.pressed ? "a ticket with no open related one waits 1 hour, else a canceled one 1 day and a done one 2" : "closed tickets wait 7 days";
  const found = split === undefined ? "" : `; ${split.open} open, ${split.closed} closed, ${split.kept} of those kept`;
  return `tracker upkeep: archive pass archived ${archived} of ${old} closed tickets old enough; ${counted}, so ${wait}${found}`;
}
/** The tickets of the `closed` old enough that `context`'s board archives at `at` under `waits`, with the After-merge checks they were chosen by: their pull requests are read from the tracker, and the rest from the board's own files. */
async function chosen(context: PullTellingContext, { closed, at, waits }: OldEnough): Promise<Chosen> {
  const { source, settings: { stateDir: stateDirectory }, store } = context;
  const openPulls = openPullKeys(await source.pullStates(closed.map(({ key }) => key)));
  const checks = loadChecks(afterMergeChecksPath(stateDirectory));
  const kept = new Set([...unsettledOnBoard(store.get()), ...watchedKeys(stateDirectory)]);
  return { tickets: toArchive(closed, { openPulls, kept, checks, waits }, at), checks };
}

/** The keys of `pulls` (each key's pull requests by address) with a pull request still open. PURE. */
const openPullKeys = (pulls: ReadonlyMap<string, Readonly<Record<string, PullState>>>): Set<string> =>
  new Set([...pulls].filter(([, states]) => Object.values(states).includes("open")).map(([key]) => key));

/** The keys of `queue`'s runs that are not settled: every run not finished, and each finished one neither the tracker nor its pull requests have settled. PURE. */
export function unsettledOnBoard(queue: Queue): Set<string> {
  return new Set([...queue.entries.filter(({ phase }) => phase !== "finished").map(({ ticket }) => ticket.key), ...unsettledKeys(queue)]);
}

/** The keys of `stateDirectory`'s board-reliability watches (A11-366) that have not held yet: a watch may still reopen its ticket, which the board does not do to an archived one. */
function watchedKeys(stateDirectory: string): string[] {
  return Object.values(loadWatches(reliabilityWatchesPath(stateDirectory)).watches).filter(({ state }) => state !== "held").map(({ key }) => key);
}

/** Archive each of `tickets` through `context`'s tracker, in order, saying each through `say` with whether `checks` held its After-merge checks. A refused archive ends the pass; the next pass tries it again. Answers how many the tracker archived. */
async function archiveEach(context: ArchivingContext, { tickets, checks }: Chosen, say: Say): Promise<number> {
  let archived = 0;
  for (const ticket of tickets) {
    if (!(await archiveAndCount(context, { ticket, checks }, say))) break;
    archived += 1;
  }
  return archived;
}

/** Archive the ticket of `one` through `context`'s tracker, telling `say`, and take it off the recorded count, so the filing room is right before the next count. Answers whether the tracker archived it. */
async function archiveAndCount(context: ArchivingContext, one: Readonly<ClosedTicketChecks>, say: Say): Promise<boolean> {
  const done = await archiveOne(context.source, one, say);
  if (done) changeUpkeep(context.settings.stateDir, (record) => withArchived(withActive(record, -1), one.ticket, context.now()));
  return done;
}

/** `record` with `ticket`, archived at `now`, among those closed within {@link WINDOW_MS}, the time a closed ticket still covers a filing; the older ones are dropped. PURE. */
function withArchived(record: TrackerUpkeep, ticket: ClosedTicket, now: number): TrackerUpkeep {
  const { key, closedAt } = ticket;
  const all = Object.entries({ ...record.recentlyArchived, [key]: closedAt });
  return { ...record, recentlyArchived: Object.fromEntries(all.filter(([, at]) => now - at < WINDOW_MS)) };
}

/** Archive `ticket` through `source`, and say through `say` that it was, with whether `checks` held its After-merge checks, or that the tracker refused. Answers whether it was archived. */
async function archiveOne(source: Offering<TicketSource, "archive">, { ticket, checks }: Readonly<ClosedTicketChecks>, say: Say): Promise<boolean> {
  const refused = await archiveRefusalOf(source, ticket.key);
  say(refused === null ? archivedLine(ticket, checks) : `tracker upkeep: the tracker did not archive ${ticket.key}, so this pass stops: ${refused}`);
  return refused === null;
}

/**
 * The message the tracker refused to archive `key` with, or null when it archived it.
 * @param source the tracker
 * @param key the ticket's key
 */
async function archiveRefusalOf(source: Offering<TicketSource, "archive">, key: string): Promise<string | null> {
  try {
    await source.archive(key);
    return null;
  } catch (error: unknown) {
    return messageOf(error);
  }
}
/** The log's line for the archived `ticket`: its key, the day it closed, and whether `checks` held any of its After-merge checks. PURE. */
function archivedLine(ticket: ClosedTicket, checks: ChecksFile): string {
  const checked = Object.values(checks.checks).some((check) => check.key === ticket.key) ? "its After-merge checks passed" : "it has no After-merge checks";
  return `archived ${ticket.key}: closed ${new Date(ticket.closedAt).toISOString().slice(0, 10)}, ${checked}`;
}
