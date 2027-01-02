// @ts-check
/**
 * The edge rules here are the one set shared by the overlap hold and the queue's hold of a stopped run.
 * Like the rest of `board-view/`, this file is sent to the browser as one script with its relative imports dropped.
 */
import { rememberedBy } from "./file-holds/overlap-hold/remembered.ts";
import { isRoundOnOpenPull } from "./pull-reviews/round-pulls.ts";
import { openPulls, pullsOf, type ViewBlocker, type ViewEntry } from "./view-types-and-filters.ts";
import type { Board } from "./waits-on.types.ts";

/**
 * The repository a run is planned for: the planner's, when its batch named one, else its project's (`project-repository.ts`). A planner's `null` falls back
 * to the project's, so a planner that names none does not suppress the default. PURE.
 *
 * @param entry the run, whose planned and project repositories are read
 */
export const repositoryOf = (entry: Pick<ViewEntry, "plannedRepo" | "projectRepo">): string | null => entry.plannedRepo ?? entry.projectRepo ?? null;

/**
 * The tickets a stopped run is queued behind that its blockers, as the tracker last listed them, do not name. PURE.
 *
 * @param entry the run
 */
export const unlistedStops = (entry: ViewEntry): string[] =>
  (entry.stoppedForBlocker?.keys ?? []).filter((key) => (entry.blockers ?? []).every((blocker) => blocker.key !== key));

/**
 * The tracker's states of a ticket that a wait on it ends in: `completed`, because its work is done, and `canceled` and `duplicate`, because it will never finish. One set, read by the queue's start gate
 * (`isDoneFor`), a stopped run's ticket wait ({@link hasTicketWaitEnded}), the wait edges ({@link isStillAhead}) and a worker's brief, so no reader holds a run for a ticket another lets go of.
 */
const WAIT_ENDS: ReadonlySet<string> = new Set(["completed", "canceled", "duplicate"]);

/**
 * Whether a ticket in the tracker's `state` ends every wait on it: done, or never to finish ({@link WAIT_ENDS}). PURE.
 *
 * @param state the ticket's state in the tracker
 */
export const doesWaitEndIn = (state: string): boolean => WAIT_ENDS.has(state);

/**
 * Whether a ticket in the tracker's `state` will never finish: canceled, or marked a duplicate. It holds nothing, and a card says why. PURE.
 *
 * @param state the ticket's state in the tracker
 */
export const doesNeverFinish = (state: string): boolean => state === "canceled" || state === "duplicate";

/**
 * Whether the board stopped the run for a wait on this blocker. PURE.
 *
 * @param entry the run
 * @param blocker the blocker the run may have been stopped for
 */
export const isStoppedFor = (entry: ViewEntry, blocker: ViewBlocker): boolean => (entry.stoppedForBlocker?.keys ?? []).includes(blocker.key);

/**
 * Whether the wait a run was stopped for has ended for a blocker in the tracker's `state`: completed, canceled or a duplicate ({@link doesWaitEndIn}), as the wait's own reading judges it. Merged pull requests do not end it here, as they let an ordinary
 * blocker go: a run let go on a merge that leaves its ticket open would declare a wait for the whole ticket again, and be stopped again. A wait its worker declared on a pull request is released by the board instead (`ended-pull-waits.ts`, HEY-557). PURE.
 *
 * @param state the ticket's state in the tracker
 */
export const hasTicketWaitEnded = (state: string): boolean => doesWaitEndIn(state);


/**
 * The tickets each ticket's idle worker declared a wait on ({@link declaredIn}), by ticket key, given every run on the board and read in one pass over it: what the wait cycles read (`wait-cycles.ts`) beside what the overlap hold reads. PURE.
 *
 * @param entries every run on the board
 */
export function declaredWaits(entries: readonly ViewEntry[]): ReadonlyMap<string, readonly string[]> {
  const board = boardOf(entries);
  const declared = new Map<string, string[]>();
  for (const entry of entries) declared.set(entry.ticket.key, [...(declared.get(entry.ticket.key) ?? []), ...declaredIn(entry, board)]);
  return declared;
}

/**
 * The tickets a run's idle worker declared a wait on, or [] when it declared none: while the run is live and its worker sits idle in a declared wait (`working.waiting`), each ticket the wait names and the ticket whose
 * run has a pull request it names. A worker woken from its wait, or at work again, waits on none of those. The tickets of a wait are the wait's, so a fleet job and a CI run add none. PURE.
 *
 * @param entry the run
 * @param board the pull requests on the board, by their owning ticket
 */
function declaredIn(entry: ViewEntry, board: Board): string[] {
  const isParked = (entry.phase === "starting" || entry.phase === "running") && entry.working?.waiting === true;
  if (!isParked) return [];
  return (entry.working?.waits ?? []).flatMap((wait) => {
    if (wait.kind === "file") return (entry.fileRelease?.out ?? []).filter(({ path }) => path === wait.path).map(({ key }) => key);
    if (wait.kind === "ticket") return [wait.key];
    const owner = wait.kind === "pullRequest" ? board.pullOwner.get(wait.url) : undefined;
    return owner === undefined ? [] : [owner];
  });
}

/** Each open pull request of the run `entry` with the run's ticket, found once for each entry. */
const ownedPullsOf = rememberedBy((entry: ViewEntry) => openPulls(entry).map(({ url }) => [url, entry.ticket.key] as const));

function boardOf(entries: readonly ViewEntry[]): Board {
  return { pullOwner: new Map(entries.flatMap(ownedPullsOf)) };
}

/**
 * The tickets a run waits on directly: its blockers that may still hold it ({@link blockersOf}, {@link isStillAhead}), then the tickets its worker declared a wait on ({@link declaredIn}). PURE.
 *
 * @param entry the run
 * @param board the pull requests on the board, by their owning ticket
 */
const directWaits = (entry: ViewEntry, board: Board): string[] => [...sequencedBlockers(entry).filter(isStillAhead).map(({ key }) => key), ...declaredIn(entry, board)];

/**
 * Whether a blocker may still hold the run it blocks: the tracker has not settled it ({@link doesWaitEndIn}), and its pull requests have not all merged. PURE.
 *
 * @param blocker a ticket the run waits on, as the board lists it
 * @param blocker.state the blocker's state in the tracker
 * @param blocker.pulls the states of the blocker's pull requests, by address
 */
function isStillAhead({ state, pulls = {} }: ViewBlocker): boolean {
  const states = Object.values(pulls);
  return !doesWaitEndIn(state) && (!states.includes("merged") || states.includes("open"));
}

/**
 * The blockers a run is sequenced behind, which it waits for and which are never held against it: all of {@link blockersOf}, except for a review round on an open pull request, which waits on none of its ticket's other
 * blockers (the pull request exists already) and so is sequenced behind only the tickets its worker waited on. PURE.
 *
 * @param entry the run
 */
export function sequencedBlockers(entry: ViewEntry): readonly ViewBlocker[] {
  const blockers = blockersOf(entry);
  return isRoundOnOpenPull(entry) ? blockers.filter((blocker) => isStoppedFor(entry, blocker)) : blockers;
}

/**
 * A run's blockers: those the tracker last listed, then each ticket its stopped run is queued behind (`stoppedForBlocker`) that the list does not name yet, with the tracker's state last read of it ("unknown" before
 * any read). The board records the relation in the tracker as it stops the run, but the list is read later, and a tracker may not record it at all, so the stop's own record holds the run meanwhile. PURE.
 *
 * @param entry the run
 */
export function blockersOf(entry: ViewEntry): readonly ViewBlocker[] {
  const states = entry.stoppedForBlocker?.states;
  return [...stackBlockersOf(entry), ...unlistedStops(entry).map((key) => ({ key, state: states?.[key] ?? "unknown", status: "" }))];
}

/**
 * The blockers a run may be stacked on: those the tracker last listed, and the run it was started stacked on because their files overlap (`overlapStack`), as a blocker that carries its branch, head and pull requests (read from `entries` where the run is on the queue), so that it passes
 * `stackBaseOf` and is never waited for. The tracker's own entry for it wins, when the tracker lists it. A run the board recorded no overlap stack for has its listed blockers alone. PURE.
 * The state of its pull requests is the run's own where the run is on the queue, so a base that has merged is done, and otherwise the one recorded as the stack was made.
 *
 * @param entry the run
 * @param entries every run on the board, where the stacked run may be on the queue
 */
export function stackBlockersOf(entry: ViewEntry, entries: readonly ViewEntry[] = []): readonly ViewBlocker[] {
  const listed = entry.blockers ?? [];
  const stack = entry.overlapStack;
  if (stack === undefined || listed.some(({ key }) => key === stack.key)) return listed;
  const below = entries.find((other) => other.ticket.key === stack.key);
  const pulls = below !== undefined && pullsOf(below).length > 0 ? Object.fromEntries(pullsOf(below).map(({ url }) => [url, below.pullStates?.[url] ?? "open"])) : (stack.url === null ? {} : { [stack.url]: "open" });
  return [...listed, { key: stack.key, state: "started", status: "", branch: stack.branch, ...(stack.head !== null && { head: stack.head }), pulls }];
}

/**
 * The tickets whose runs wait on ticket `key`, directly ({@link directWaits}) or through the tickets those wait on, each once, and never `key` itself. One walk back from `key` over the board's waits, so a caller
 * that asks it of every holder of a run's paths walks the board once. PURE.
 *
 * @param key the ticket whose waiters are wanted
 * @param entries every run on the board
 */
export function waitersOn(key: string, entries: readonly ViewEntry[]): ReadonlySet<string> {
  const waitedBy = waitedByOf(entries);
  const found = new Set<string>();
  const toFollow = [...(waitedBy.get(key) ?? [])];
  for (let waiter = toFollow.pop(); waiter !== undefined; waiter = toFollow.pop()) {
    if (waiter !== key) toFollow.push(...unfoundWaitersOf(waiter, found, waitedBy));
  }
  return found;
}

/** The runs that wait directly on each ticket, built once for each list of runs. */
const waitedByOf = rememberedBy(waitersByTicket);

function waitersByTicket(entries: readonly ViewEntry[]): ReadonlyMap<string, readonly string[]> {
  const board = boardOf(entries);
  const waitedBy = new Map<string, string[]>();
  for (const entry of entries) for (const target of directWaits(entry, board)) addWaiter(waitedBy, target, entry.ticket.key);
  return waitedBy;
}

function addWaiter(waitedBy: Map<string, string[]>, target: string, waiter: string): void {
  const waiters = waitedBy.get(target) ?? [];
  waiters.push(waiter);
  waitedBy.set(target, waiters);
}

function unfoundWaitersOf(waiter: string, found: Set<string>, waitedBy: ReadonlyMap<string, readonly string[]>): readonly string[] {
  if (found.has(waiter)) return [];
  found.add(waiter);
  return waitedBy.get(waiter) ?? [];
}
