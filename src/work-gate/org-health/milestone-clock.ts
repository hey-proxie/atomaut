/**
 * The primary milestone's clock: its exact start from GitHub's own events and pull requests, and the correction it makes to the proxy's reading.
 */
import { defaultRun, repositoryNow } from "../reads/read-memo-and-exit.ts";
import { CLAIM_LABEL } from "../../claims/claim-labels.ts";
import { SESSION_PREFIX } from "../../project/project-vocabulary.ts";
import { SIGNALS, MILESTONE_CLOCK_MINUTES } from "../../org-health/thresholds.ts";
import { milestoneClockReading, orgHealthOrders } from "../../org-health/fleet-build-readings.ts";
import { declaredClosedRows } from "../../row-claim/file-overlap-rule.ts";
import { rows } from "../../plugins/rows.ts";
import { mergeRepositories } from "./tick-read-scope.ts";
import type { ClockOrderReplacement, ClockReportOptions, ClosedMovesInput, ExactClockInput, ExactStartInput, MilestoneMoveTimesInput, MilestoneMoves, MilestoneMovesInput, MilestoneMovesSeams, PageReader, SinceWindow, TakeNewestPageInput } from "./milestone-clock.types.ts";

/**
 * #4295: THE MILESTONE CLOCK STARTS AT THE REAL LAST MOVE, not at the last merge. The tick's proxy (`lastMergedAt`) is later than the milestone's own last claim or pull request ending whenever
 * anything else merged, and EARLIER than it when a claim was released or a pull request closed with no merge: it then trips an idle milestone that moved 30 minutes ago. So when the proxy has
 * ALREADY tripped (the only path that would alarm) ONE conditional read (`readMilestoneMoves`) takes the later of the proxy and the milestone's latest move and the reading is made again.
 * A HEALTHY TICK MAKES NO EXTRA CALL: a clear or unknown proxy reading returns the orders untouched. A refused or too-short read is UNKNOWN (said on `log`, no order), never clear.
 * @param input the tick's orders and the clock's facts
 * @param input.orders the proxy's readings
 * @param input.fact the milestone clock fact, `undefined` when the tick does not ask
 * @param input.now the tick's clock, in epoch milliseconds
 * @param input.merge the last merge the tick read: its time, `null` when none
 * @param input.readMoves the exact-start read, `undefined` when the caller does not ask
 * @param input.log writes a line when the reading is unknown
 */
export function exactMilestoneClock({ orders, fact, now, merge, readMoves, log = (line) => process.stderr.write(line) }: ExactClockInput) {
  const signal = SIGNALS.MILESTONE_CLOCK;
  const proxied = orders.filter((order) => order.subject === signal);
  const hasNothingToRead = readMoves === undefined || proxied.length === 0 || !fact;
  if (hasNothingToRead || merge.lastMergedAt === null) return orders;
  const moves = exactStartOf({ readMoves, fact, now });
  const reading = moves === null ? null : milestoneClockReading({ now, fact: { ...fact, endedAt: Math.max(merge.lastMergedAt, moves.at ?? 0) } });
  reportClockReading(reading, { signal, log });
  const renewed = reading?.status === "tripped" ? orgHealthOrders([reading]) : [];
  return replaceClockOrders(orders, { signal, renewed, first: proxied[0], also: alsoTrippedOf(proxied[0].prompt) });
}

type NewestRows = NonNullable<ReturnType<typeof newestSince>>;

/**
 * When the milestone last moved, or `null` when that cannot be read: it is unknown, which the caller says.
 * @param input what the reading needs
 * @param input.readMoves reads when a milestone moved
 * @param input.fact the milestone's rows
 * @param input.now the time of this reading, in milliseconds
 */
function exactStartOf({ readMoves, fact, now }: ExactStartInput): MilestoneMoves | null {
  try {
    return readMoves({ primary: fact.primaries[0].number, openRows: fact.rows.map((r) => r.number), since: now - MILESTONE_CLOCK_MINUTES * MS_PER_MINUTE });
  } catch {
    return null;
  }
}

const MS_PER_MINUTE = 60_000;

/**
 * #4295: WHEN THE PRIMARY MILESTONE LAST HAD A CLAIM END, A ROW CLOSE OR A PULL REQUEST CLOSE, from GitHub's own event stream and no ledger of ours. Three reads, none of them on a healthy tick (`exactMilestoneClock`):
 * the tracker's issue events (a `closed` event of a milestone row, or an `unlabeled` of `session:*` or the claim label: a claim released with NO merge), and each declared repository's recently updated closed pull requests
 * (one that declares it closes an OPEN row of the milestone, merged or not: a PR closed unmerged leaves its row open, so no event of the row carries it). `at` is the latest of them inside the window, `null` when
 * nothing happened in it (the caller's start then stays the proxy); the whole answer is `null` when any read was refused or did not reach back to `since`, which is UNKNOWN and never a clear one.
 * @param input the milestone the moves are read for, its open rows and the window's start
 * @param input.primary the primary milestone's number
 * @param input.openRows the milestone's open rows, whose closes a pull request may carry
 * @param input.since `since` is the earliest instant that could still matter: `now` minus the clock's bound
 * @param seams the reads' seams: the runner, the tracker and the repositories
 * @param seams.run runs a `gh` command and returns what it printed
 * @param seams.tracker the tracker repository whose issue events are read
 * @param seams.repos the declared repositories whose recently updated closed pull requests are read
 */
export function readMilestoneMoves({ primary, openRows, since }: MilestoneMovesInput, { run = defaultRun, tracker = repositoryNow(), repos = mergeRepositories() }: MilestoneMovesSeams = {}): MilestoneMoves | null {
  const moves = milestoneMoveTimes({ primary, openRows, since, tracker, repos, run });
  if (moves === null) return null;
  const inWindow = moves.filter((at) => Number.isFinite(at) && at >= since);
  return { at: inWindow.length === 0 ? null : Math.max(...inWindow) };
}

function milestoneMoveTimes({ primary, openRows, since, tracker, repos, run }: MilestoneMoveTimesInput): number[] | null {
  const events = newestSince((page) => rows().issueEventsPage({ repo: tracker, page, pageSize: MOVE_PAGE_SIZE, run }), { since });
  if (events === null) return null;
  const moves = primaryEventMoves(events, primary);
  const owned = new Set(openRows);
  for (const repository of repos) {
    if (!didAddClosedMoves(moves, { repo: repository, tracker, owned, since, run })) return null;
  }
  return moves;
}

function primaryEventMoves(events: NewestRows, primary: number): number[] {
  return events.filter((event) => !event.pr && event.milestone === primary
    && (event.event === "closed" || (event.event === "unlabeled" && (event.label.startsWith(SESSION_PREFIX) || event.label === CLAIM_LABEL)))).map((event) => Date.parse(event.at));
}

function didAddClosedMoves(moves: number[], { repo, tracker, owned, since, run }: ClosedMovesInput): boolean {
  const closed = newestSince((page) => rows().closedPullsPage({ repo, page, pageSize: MOVE_PAGE_SIZE, run }), { since });
  if (closed === null) return false;
  for (const closedPull of closed) {
    if (declaredClosedRows(closedPull.body, { prRepo: repo, trackerRepo: tracker }).some((n) => owned.has(n))) moves.push(Date.parse(closedPull.closedAt));
  }
  return true;
}

/**
 * #4295: THE NEWEST-FIRST LIST THE CODE HOST PAGES (`readPage`), PAGE BY PAGE, UNTIL IT REACHES BACK TO `since`. Each item is projected to `{ at, ... }` (epoch-able ISO `at`, the field the list is sorted on). Returns the items, or `null`
 * when a page was refused, unparseable, or the pages ran out before the list reached `since`: an item older than the window cannot matter, but one the pages never reached might, so that is UNKNOWN and not "nothing".
 */
function newestSince(readPage: PageReader, { since }: SinceWindow): any[] | null {
  const items: unknown[] = [];
  for (let page = 1; page <= MOVE_PAGES; page++) {
    const outcome = takeNewestPage({ items, readPage, page, since });
    if (outcome !== "more") return outcome === "reached" ? items : null;
  }
  return null;
}

/** How many pages of 100 the exact-start read takes before it says it cannot see far enough (#4295). */
const MOVE_PAGES = 3;

function takeNewestPage({ items, readPage, page, since }: TakeNewestPageInput): "more" | "reached" | "refused" {
  const pageRows = readPageOrNull(readPage, page);
  if (pageRows === null) return "refused";
  items.push(...pageRows);
  const oldest = pageRows.length === 0 ? NaN : Date.parse(pageRows.at(-1).at);
  return pageRows.length < MOVE_PAGE_SIZE || oldest <= since ? "reached" : "more";
}

const MOVE_PAGE_SIZE = 100;

function readPageOrNull(readPage: PageReader, page: number): NewestRows | null {
  try {
    const rows = readPage(page);
    return Array.isArray(rows) ? rows : null;
  } catch {
    return null;
  }
}

function reportClockReading(reading: ReturnType<typeof milestoneClockReading> | null, { signal, log }: ClockReportOptions): void {
  if (reading === null) log(`org-health: ${signal} UNKNOWN -- the milestone's own last claim, row and pull request moves could not be read, so the proxy's start (the last merge) is not trusted; it is not read as clear.\n`);
  else if (reading.status === "unknown") log(`org-health: ${signal} UNKNOWN -- ${reading.detail}; it is not read as clear.\n`);
}

function replaceClockOrders(orders: ReturnType<typeof orgHealthOrders>, { signal, renewed, first, also }: ClockOrderReplacement) {
  return orders.flatMap((order) => {
    if (order.subject !== signal) return [renewed.length > 0 ? order : { ...order, prompt: withAlsoTripped(order.prompt, alsoTrippedOf(order.prompt).filter((s) => s !== signal)) }];
    return order === first ? renewed.map((o) => ({ ...o, prompt: withAlsoTripped(o.prompt, also) })) : [];
  });
}

const alsoTrippedOf = (prompt: string) => ALSO_TRIPPED.exec(prompt)?.[1].split(", ") ?? [];

const withAlsoTripped = (prompt: string, signals: string[]) =>
  prompt.replace(ALSO_TRIPPED, "") + (signals.length === 0 ? "" : `\nALSO TRIPPED (${signals.length}): ${signals.join(", ")}.`);

/** #4295: THE `ALSO TRIPPED` LINE `orgHealthOrders` ends a prompt with, read and rewritten here because the exact start can change whether the milestone clock is among them. */
const ALSO_TRIPPED = /\nALSO TRIPPED \(\d+\): ([^\n]*)\.$/;
