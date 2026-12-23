/**
 * Which pull requests the board holds out of the merge queue for a round (HEY-305): pure over the queue and what the board already holds.
 *
 * A run with a round queued or running keeps its open pull requests held, so none merges at the head the round is to change. The hold is lifted by a round that answered (`reviewed` or `ready-pr`), or by the ticket leaving the queue: a round
 * that crashed, was stopped or handed back to a person has not answered what it was for.
 *
 * @module
 */
import { openPulls, pullsOf } from "../board-view/view-types-and-filters.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";

/** A hold the board asked for, by the pull request's address: the ticket whose round it is for, and when. `refused` marks one the code host did not fully take, whose label may be on: it is asked for again, and lifted like any other. */
export type Holds = Readonly<Record<string, Readonly<{ key: string; since: number; refused?: true }>>>;

/** What a pass changes: the holds to place, those to lift on the code host, and those to drop from the record with no call. */
export type HoldChanges = Readonly<{ place: readonly { url: string; key: string }[]; lift: readonly string[]; forget: readonly string[] }>;

const LIFTING_OUTCOMES: ReadonlySet<string> = new Set(["reviewed", "ready-pr"]);

/** The difference between the holds the `queue` wants and those the board has `held`. */
export function holdChanges(queue: Queue, held: Holds): HoldChanges {
  const wanted = wantedBy(queue);
  const rest = Object.entries(held).filter(([url]) => !wanted.has(url)).map(([url, { key }]) => ({ url, act: unwanted(queue, url, key) }));
  const urlsTo = (act: "lift" | "forget"): string[] => rest.filter((each) => each.act === act).map(({ url }) => url);
  return { place: [...wanted].filter(([url]) => held[url] === undefined || held[url].refused === true).map(([url, key]) => ({ url, key })), lift: urlsTo("lift"), forget: urlsTo("forget") };
}

/** The pull requests of the `queue` that are to be held for a round, each with its ticket's key. */
function wantedBy(queue: Queue): ReadonlyMap<string, string> {
  return new Map(queue.entries.filter(hasRound).flatMap((entry) => openPulls(entry).map(({ url }) => [url, entry.ticket.key] as const)));
}

/** Whether a round of the run `entry` is due or under way: a talk session is a person's, not a round. */
function hasRound(entry: Entry): boolean {
  return entry.phase !== "finished" && entry.review !== undefined && entry.talk !== true;
}

/**
 * What to do with the hold on `url`, placed for the ticket `key`, that no round of the `queue` wants now: lift it, drop it from the record, or keep it.
 * The label also holds a pull request the queue removed three times, and that hold is the queue record's to lift, on the next push.
 */
function unwanted(queue: Queue, url: string, key: string): "lift" | "forget" | "keep" {
  const entry = queue.entries.find((each) => each.ticket.key === key);
  if (entry === undefined) return "lift";
  if (pullsOf(entry).some((pull) => pull.url === url) && !openPulls(entry).some((pull) => pull.url === url)) return "forget";
  if (entry.phase !== "finished" || !LIFTING_OUTCOMES.has(entry.outcome?.kind ?? "")) return "keep";
  return entry.queueHeads?.[url]?.step === "held" ? "forget" : "lift";
}
