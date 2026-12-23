import { eventsForRow } from "./store.ts";
import type { TraceEvent } from "./store.ts";

/**
 * `bornAt` is when the row was FILED or the pull request OPENED; `since` is when the outcome clock starts (the same instant for a pull request, the newest claim for a
 * row) and `null` when the store holds nothing that dates it (an unknown, never an age); `stoppedAt` is when a merge or a close stopped it, `null` while it runs.
 */
export type RowClock = { bornAt: number | null; since: number | null; stoppedAt: number | null };
export type ClockSubject = { repo: string; kind: "pr" | "row"; number: number };

/**
 * When the row was filed or the pull request opened.
 * @param records the item's store records, in the order GitHub wrote them
 */
const bornOf = (records: TraceEvent[]): number | null => records.find((event) => event.kind === "filed" || event.kind === "opened")?.at ?? null;

/**
 * THE CLOCK OF ONE ROW OR PULL REQUEST, from the store's records alone.
 * The gate's clock is not fed from this while it runs: the gate does not ingest the store on each tick, so every item would be aged from the last ingest.
 * @param events the store's events (`readStore`), any number of items
 * @param subject the row or pull request to date
 */
export function clockFeedOf(events: TraceEvent[], subject: ClockSubject): RowClock {
  const records = recordsOf(events, subject);
  return { bornAt: bornOf(records), since: startOf(records, subject.kind), stoppedAt: stopOf(records) };
}

/**
 * When a merge or a close stopped it: a merge if there was one, else the newest close. A comment, a label, a push and a hold are not in this answer, which is the
 * clock's own rule: only a merge or a close stops it.
 * The store has no reopened event, so an item closed and opened again reads as stopped.
 * @param records the item's store records, in the order GitHub wrote them
 */
function stopOf(records: TraceEvent[]): number | null {
  const merged = records.find((event) => event.kind === "merged");
  return merged?.at ?? records.filter((event) => event.kind === "closed").at(-1)?.at ?? null;
}

/**
 * When the clock starts. A pull request's is when it was OPENED. A row's is its NEWEST claim record, as the clock's own `claimRecordOf` reads it: a newest record that
 * is a RELEASE is no claim, so the row has no age (`null`) and is not read as young.
 * @param records the item's store records, in the order GitHub wrote them
 * @param kind "pr" for a pull request, "row" for a row
 */
function startOf(records: TraceEvent[], kind: "pr" | "row"): number | null {
  if (kind === "pr") return bornOf(records);
  const newest = records.filter((event) => event.kind === "claimed" || event.kind === "released").at(-1);
  return newest?.kind === "claimed" ? newest.at : null;
}

/**
 * The store's github records of ONE item, in the order GitHub wrote them. The id prefix names the repository: `eventsForRow` finds a number in any repository, and a
 * row and a pull request of another repository with the same number would otherwise date this one.
 * @param events the store's events, any number of items
 * @param subject the item to find: its repository, kind and number
 * @param subject.repo the repository the item belongs to
 * @param subject.kind "pr" for a pull request, "row" for a row
 * @param subject.number the item's number
 */
function recordsOf(events: TraceEvent[], { repo, kind, number }: ClockSubject): TraceEvent[] {
  const ofItem = eventsForRow(events, kind === "pr" ? { rows: [], prs: [number] } : { rows: [number], prs: [] });
  return ofItem.filter((event) => event.source === "github" && event.id.startsWith(`gh:${repo}#${number}:`));
}

/**
 * How long, in milliseconds: to the stop where a merge or a close stopped it, else to `now`. `null` when nothing dates the item, never zero.
 * @param clock the item's clock
 * @param clock.since when the clock starts, `null` when nothing dates it
 * @param clock.stoppedAt when a merge or a close stopped it, `null` while it runs
 * @param now the current time, in milliseconds
 */
export function openMsOf({ since, stoppedAt }: RowClock, now: number): number | null {
  return since === null ? null : (stoppedAt ?? now) - since;
}
