/**
 * What an ingest asks of the index about the events that wait: the calls a turn now follows, the compactions a summary request may now measure, and the wakes with no told outcome.
 */
import type { TraceEvent } from "./event-types.ts";
import type { Location } from "./index-catch-up.ts";
import type { IndexView, TraceIndex } from "./trace-index.ts";

const MS_PER_SECOND = 1000;

const locations = (view: IndexView, sql: string, ...values: (string | number)[]) => view.statement(sql).all(...values) as Location[];

/**
 * The waiting `gh` calls that could be keyed now: those a turn of their session follows, in a later second, and those with no session (a record of before #3589, which keying settles).
 * @param index the store's index
 * @returns the calls, as stored
 */
export function keyableCalls(index: TraceIndex): TraceEvent[] {
  return index.locked((view) => locations(view, `SELECT offset, length FROM events AS call WHERE waiting = 1 AND kind = 'gh_call' AND (owner IS NULL
      OR EXISTS (SELECT 1 FROM events WHERE owner = call.owner AND kind = 'turn' AND at >= call.at + ${MS_PER_SECOND})) ORDER BY offset`).map(view.read));
}

/**
 * The first turn of a transcript that ended in a later second than `at`.
 * @param view the index
 * @param transcript the transcript's id
 * @param at the time of the call, in milliseconds
 * @returns the turn, or undefined
 */
export function turnFollowing(view: IndexView, transcript: string, at: number): TraceEvent | undefined {
  const [found] = locations(view, "SELECT offset, length FROM events WHERE owner = ? AND kind = 'turn' AND at >= ? ORDER BY at, offset LIMIT 1", transcript, at + MS_PER_SECOND);
  return found && view.read(found);
}

/**
 * What `withCompactionUsage` needs of the store for a batch: the summary requests of the sessions that have a compaction in the batch or one waiting, and the waiting compactions of those sessions.
 * @param index the store's index
 * @param transcripts the transcripts of the batch's compactions
 * @returns the stored events
 */
export function compactionEvidence(index: TraceIndex, transcripts: string[]): TraceEvent[] {
  return index.locked((view) => {
    const waiting = view.statement("SELECT owner, offset, length FROM events WHERE waiting = 1 AND kind = 'compaction' ORDER BY offset").all() as (Location & { owner: string | null })[];
    const sessions = new Set([...transcripts, ...waiting.flatMap(({ owner }) => (owner === null ? [] : [owner]))]);
    const requests = new Map([...sessions].map((session) => [session, locations(view, "SELECT offset, length FROM events WHERE owner = ? AND kind = 'api_request'", session)]));
    const asked = waiting.filter(({ owner }) => owner !== null && (requests.get(owner)?.length ?? 0) > 0);
    return [...[...requests.values()].flat(), ...asked].map(view.read);
  });
}

/**
 * The calls the store holds per `<hour>\t<account>`.
 * @param index the store's index
 * @returns the counts
 */
export function storedCallsPerHour(index: TraceIndex): Map<string, number> {
  return index.locked((view) => new Map((view.statement("SELECT hour, account, calls FROM calls_per_hour").all() as { hour: string; account: string; calls: number }[])
    .map(({ hour, account, calls }) => [`${hour}\t${account}`, calls])));
}

/**
 * The wakes with no told outcome.
 * @param index the store's index
 * @returns their ids
 */
export function waitingWakeIds(index: TraceIndex): string[] {
  return index.locked((view) => (view.statement("SELECT id FROM events WHERE waiting = 1 AND kind = 'wake' ORDER BY offset").all() as { id: string }[]).map(({ id }) => id));
}

/** A row of the index: where an event is, with what a wake's evidence is compared on. */
export type Entry = Location & { id: string; at: number; owner: string | null; };

const ENTRY = "SELECT id, at, owner, offset, length FROM events";

/**
 * A wake, the next wake of its session, and its turns, as the index holds them: nothing is read from the file.
 * @param view the index
 * @param id the wake's id
 * @returns the entries, or null for an id the index no longer holds
 */
export function wakeEntries(view: IndexView, id: string): { wake: Entry; next: Entry | undefined; turns: Entry[]; } | null {
  const wake = view.statement(`${ENTRY} WHERE id = ?`).get(id) as Entry | undefined;
  if (wake === undefined) return null;
  const next = view.statement(`${ENTRY} WHERE owner = ? AND kind = 'wake' AND (at, id) > (?, ?) ORDER BY at, id LIMIT 1`).get(wake.owner, wake.at, wake.id) as Entry | undefined;
  return { wake, next, turns: view.statement(`${ENTRY} WHERE wake = ? ORDER BY offset`).all(id) as Entry[] };
}

/**
 * The `gh` calls of some transcripts within a span of time.
 * @param view the index
 * @param transcripts the transcripts' ids
 * @param span the first and last time counted
 * @param span.from the first time
 * @param span.to the last time
 * @returns where the calls are
 */
export function callEntries(view: IndexView, transcripts: (string | null)[], { from, to }: { from: number; to: number; }): Location[] {
  const known = new Set(transcripts.flatMap((id) => (id === null ? [] : [id])));
  return [...known].flatMap((id) => locations(view, "SELECT offset, length FROM events WHERE owner = ? AND kind = 'gh_call' AND at BETWEEN ? AND ?", id, from, to));
}

/**
 * The evidence a wake was last ruled on when nothing was to be written.
 * @param view the index
 * @param id the wake's id
 * @returns it, or undefined
 */
export const askedEvidence = (view: IndexView, id: string): string | undefined => (view.statement("SELECT evidence FROM asked WHERE id = ?").get(id) as { evidence: string } | undefined)?.evidence;

/**
 * Keeps the evidence a wake was ruled on, so it is not read again until that changes.
 * @param view the index
 * @param id the wake's id
 * @param evidence what was ruled on
 */
export function keepAsked(view: IndexView, id: string, evidence: string): void {
  view.statement("INSERT INTO asked (id, evidence) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET evidence = excluded.evidence").run(id, evidence);
}
