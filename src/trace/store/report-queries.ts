/**
 * What a report asks of the store through its index, so that it reads the lines it prints and not the whole file. Each query may select more than the report wants, never less: the report's own filter decides.
 * The lines are read inside the `locked` call that found them, because an ingest can blank a line between the two.
 */
import { closeSync, openSync } from "node:fs";

import type { TraceEvent } from "./event-types.ts";
import type { Location } from "./index.types.ts";
import { REPORTED_KINDS } from "./index-database.ts";
import type { CountRow, EventTaker, KindSelection, ReportedEvents, Span, Subjects, TurnEntry } from "./report-queries.types.ts";
import { eachPlacedLine, eventOfLine, readStore } from "./store-reading.ts";
import { hasUsableIndex, openTraceIndex } from "./trace-index.ts";
import type { IndexView, TraceIndex } from "./trace-index.types.ts";

const ofSubject = (subject: "row" | "pr") => `SELECT event FROM about WHERE subject = '${subject}' AND number IN (SELECT value FROM json_each(?))`;
const ofKinds = (which: string) => `SELECT offset, length FROM events INDEXED BY events_kind WHERE ${REPORTED_KINDS} ${which} AND IFNULL(at, 0) BETWEEN ? AND ? ORDER BY offset`;

/** Every query a report runs. Events come back in file order, which is the order `readStore` gives them; one with no time counts as of time 0, as a report compares a `null`. */
export const REPORT_QUERIES = {
  about: `SELECT offset, length FROM events WHERE rowid IN (${ofSubject("row")} UNION ${ofSubject("pr")}) ORDER BY offset`,
  ofKinds: ofKinds("AND kind IN (SELECT value FROM json_each(?))"),
  ofEveryKind: ofKinds(""),
  turnsAfter: "SELECT offset, length, at FROM events WHERE session = ? AND at > ? ORDER BY at, offset",
  count: "SELECT COUNT(*) AS count FROM events",
};

const readAll = (view: IndexView, locations: Location[]) => locations.map(view.read);

const aboutIn = (view: IndexView, { rows, prs }: Subjects) => readAll(view, view.statement(REPORT_QUERIES.about).all(JSON.stringify(rows), JSON.stringify(prs)) as Location[]);

/**
 * The events that name any of these rows or pull requests, of any repository.
 * @param index the store's index
 * @param subjects the rows and pull requests
 * @returns the events, in file order
 */
export function eventsAbout(index: TraceIndex, subjects: Subjects): TraceEvent[] {
  return index.locked((view) => aboutIn(view, subjects));
}

/**
 * What the map reads: the events about its rows and pull requests, and the turns that follow each of their compactions in its session, which may be about another row.
 * @param index the store's index
 * @param subjects the rows merged in the map's window, and the pull requests that close them
 * @returns the events, each once
 */
export function mapEvents(index: TraceIndex, subjects: Subjects): TraceEvent[] {
  return index.locked((view) => {
    const about = aboutIn(view, subjects);
    const following = about.filter((event) => event.kind === "compaction").flatMap((compaction) => turnsAfter(view, compaction));
    return new Map([...about, ...following].map((event) => [event.id, event])).values().toArray();
  });
}

/** The first turn, in `view`, of the session of `compaction` that re-read its window, and every other such turn of that millisecond, so the map breaks the tie as it does. */
function turnsAfter(view: IndexView, compaction: TraceEvent): TraceEvent[] {
  const found: TraceEvent[] = [];
  for (const entry of view.statement(REPORT_QUERIES.turnsAfter).iterate(compaction.session, compaction.at) as Iterable<TurnEntry>) {
    if (found.length > 0 && entry.at !== found[0].at) break;
    found.push(...rereading(view.read(entry)));
  }
  return found;
}

/** `turn` when it re-read its session's window: not a subagent's, whose window is its own, and with tokens. */
const rereading = (turn: TraceEvent): TraceEvent[] => (turn.sidechain || !turn.tokens ? [] : [turn]);

/**
 * One pass over the whole store that keeps no event: each id once, at its last copy. It holds no lock while it reads, since a pass over a large store could outlast another writer's wait, so an event
 * corrected during the pass can be taken twice. A line still being written is skipped.
 * @param index the store's index
 * @param take called with each event, in file order
 */
export function eachStoredEvent(index: TraceIndex, take: EventTaker): void {
  const { fd, superseded } = index.locked((view) => openedWithSuperseded(view, index.path));
  try {
    eachPlacedLine(fd, (line, terminated, at) => {
      if (!terminated || line.length === 0 || superseded.has(at.offset)) return;
      const event = eventOfLine(line, at);
      if (event !== null) take(event);
    });
  } finally {
    closeSync(fd);
  }
}

/** The file at `path` opened while `view` holds the lock, so that a rewrite cannot put another file under the offsets of the superseded lines. */
function openedWithSuperseded(view: IndexView, path: string) {
  const superseded = new Set((view.statement("SELECT offset FROM duplicates").all() as Pick<Location, "offset">[]).map(({ offset }) => offset));
  return { fd: openSync(path, "r"), superseded };
}

/**
 * What the wake cache reads: every turn, wake and compaction, of any time, because the turn before its window is still the previous turn.
 * @param index the store's index
 * @returns the events, in file order
 */
export const wakeCacheEvents = (index: TraceIndex) => eventsOfKinds(index, { kinds: ["turn", "wake", "compaction"] });

/**
 * The events of some kinds, or of every kind but `gh_call` and `api_request`, within a span of time.
 * @param index the store's index
 * @param selection which events
 * @param selection.kinds the kinds, or left out for every kind the index holds by kind
 * @param selection.from the first time counted
 * @param selection.to the last time counted
 * @returns the events, in file order
 */
export function eventsOfKinds(index: TraceIndex, { kinds, from = -Infinity, to = Infinity }: KindSelection = {}): TraceEvent[] {
  const [query, ...which] = kinds === undefined ? [REPORT_QUERIES.ofEveryKind] : [REPORT_QUERIES.ofKinds, JSON.stringify(kinds)];
  return index.locked((view) => readAll(view, view.statement(query).all(...which, from, to) as Location[]));
}

/**
 * What the split of wake outcomes reads: the wakes of its window.
 * @param index the store's index
 * @param window the window counted
 * @returns the events, in file order
 */
export const wakeOutcomeEvents = (index: TraceIndex, window: Span) => eventsOfKinds(index, { kinds: ["wake"], ...window });

/**
 * What `cost` reads: the turns since `since`.
 * @param store the store's path
 * @param since the first time counted, or null for every turn
 * @returns the events, and how many the store holds
 */
export const costEvents = (store: string, since: number | null) => reportedEvents(store, { kinds: ["turn"], from: since ?? undefined });

/**
 * The events of a command that does not ingest, which may be pointed at a backup or a copy: through the index when the store has a usable one, else by reading the whole file, so no index is built or built again.
 * A missing store reads as empty and is not created.
 * @param store the store's path
 * @param selection the kinds and span the command counts; a read of the whole file gives every event
 * @returns the events, and how many the store holds
 */
export function reportedEvents(store: string, selection: KindSelection): ReportedEvents {
  if (!hasUsableIndex(store)) {
    const events = readStore(store);
    return { events, count: events.length };
  }
  using index = openTraceIndex(store);
  return { events: eventsOfKinds(index, selection), count: eventCount(index) };
}

/**
 * What `manager-spend` reads: the turns and wakes of its day.
 * @param store the store's path
 * @param day the span of the day
 * @returns the events, and how many the store holds
 */
export const spendEvents = (store: string, day: Span) => reportedEvents(store, { kinds: ["turn", "wake"], ...day });

/**
 * How many events the store holds, each id once.
 * @param index the store's index
 * @returns the count
 */
export function eventCount(index: TraceIndex): number {
  return index.locked((view) => Number((view.statement(REPORT_QUERIES.count).get() as CountRow).count));
}
