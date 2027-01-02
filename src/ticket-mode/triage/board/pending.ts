// @ts-check
/**
 * What the record still asks of the board (HEY-675): the notes to close, the duplicates to add to an open ticket, the tickets to file and to queue. PURE, from the verdicts that stand and the filings recorded, so that a
 * later run does what a ceiling or a failure left undone without judging anything again.
 */
import { isTicketKey } from "../../board-filing/held/marks.ts";
import { find } from "../../queue/queue-entries-and-outcomes.ts";
import type { TriageFiling } from "../../queue-store/triage-runs.types.ts";
import { acceptedGroups } from "../grouping.ts";
import { isClosingVerdict } from "../proof.ts";
import type { Group } from "../triage.types.ts";
import { isTooOldToClose } from "./closing-age.ts";
import type { Counted, LeftAsk } from "./pending.types.ts";
import type { Standing } from "./standing.types.ts";
import { importanceOf, partsOf, rankOf } from "./ticket-text.ts";
import type { Parted } from "./ticket-text.types.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * What a run that judges nothing would do now, in words, or null when there is nothing: a close or a duplicate not done yet, findings not marked, or a ticket to file or queue that the day's ceilings and the tracker allow.
 * @param ask the standing verdicts, the filings, the settings, the time, the queue and the tracker's room
 */
export function leftUndone(ask: LeftAsk): string | null {
  const words = Object.entries(leftCounts(ask)).flatMap(([what, count]) => (count === 0 ? [] : `${count} ${what}`));
  return words.length === 0 ? null : `left from earlier: ${words.join(", ")}`;
}

function leftCounts({ standing, filings, settings, now, queue, room }: LeftAsk): Readonly<Record<string, number>> {
  const today = countedToday(filings, now);
  const added = [...toAdd(standing)].filter(([key]) => find(queue, key) === undefined).flatMap(([, members]) => members);
  return {
    "notes to close": toClose(standing, now).length,
    "duplicates to add": added.length,
    "filed tickets to mark": filings.filter(({ unmarked }) => unmarked !== undefined).length,
    "tickets to file": room !== 0 && today.filed < settings.filePerDay ? toFile(standing, filings).parts.length : 0,
    "tickets to queue": today.queued < settings.queuePerDay ? toQueue(filings).length : 0,
  };
}

/**
 * Those of the `standing` notes to close at `now`: proven, agreed by the second reader, judged recently enough, no person's to decide and never opened again. One already marked as closed that still stands is one whose
 * dismissal was never written.
 */
export const toClose = (standing: readonly Standing[], now: number): Standing[] => standing.filter(({ kept: { at, verdict }, note, isReopened }) =>
  isClosingVerdict(verdict) && verdict.secondLook?.answer === "agrees" && !isTooOldToClose(at, now) && verdict.escalation === undefined && note.escalation === undefined && !isReopened);

/** The duplicates among `standing` to add to a ticket, by the ticket's key: those of a ticket and not of a note, that name no escalation item. */
export function toAdd(standing: readonly Standing[]): ReadonlyMap<string, Standing[]> {
  const added = standing.filter(({ kept: { verdict, owner }, note }) => verdict.verdict === "duplicate" && owner === undefined && isTicketKey(verdict.duplicateOf ?? "")
    && verdict.escalation === undefined && note.escalation === undefined);
  return Map.groupBy(added, ({ kept }) => kept.verdict.duplicateOf as string);
}

/**
 * The tickets to file, in order of importance: each run's groups over the notes that still stand in them and have no ticket, by the same rules as when they were proposed.
 * @param standing the verdicts that stand
 * @param filings the filings recorded
 */
export function toFile(standing: readonly Standing[], filings: readonly TriageFiling[]): Parted {
  const filed = filedIds(filings);
  const members = standing.filter(({ kept }) => kept.owner === undefined && !filed.has(kept.id));
  const byId = new Map(members.map((each) => [each.kept.id, each]));
  const groups = takenGroups(members, filed);
  const parted = groups.map((group) => rankedParts(group, group.ids.flatMap((id) => byId.get(id) ?? []))).toSorted((a, b) => a.rank - b.rank);
  return { parts: parted.flatMap(({ parts }) => parts), tooLong: parted.flatMap(({ tooLong }) => tooLong) };
}

/** The ids of the notes the `filings` that have a key hold. */
const filedIds = (filings: readonly TriageFiling[]): ReadonlySet<string> => new Set(filings.flatMap(({ key, ids }) => (key === undefined ? [] : ids)));

/** The groups that may become tickets of `members`: one of which a ticket is `filed` already was accepted then, and what is left of it is filed as it stands; any other is held to the rules again. */
function takenGroups(members: readonly Standing[], filed: ReadonlySet<string>): Group[] {
  const isBegun = ({ kept }: Standing): boolean => kept.group?.ids.some((id) => filed.has(id)) === true;
  const fresh = members.filter((each) => !isBegun(each));
  const { groups } = acceptedGroups(proposedOf(fresh), members.map(({ note }) => note), members.map(({ kept }) => kept.verdict));
  return [...leftOf(members.filter(isBegun)), ...groups];
}

/** Each group of `members` with exactly those of them in it. */
function leftOf(members: readonly Standing[]): Group[] {
  return byGroup(members).map(({ group, each }) => ({ ...group, ids: each.map(({ kept }) => kept.id) }));
}

/** The groups the runs put notes in, each with those of `members` still in it; a duplicate is joined again by the rules. */
function proposedOf(members: readonly Standing[]): Group[] {
  const grouped = members.filter(({ kept }) => kept.group !== undefined);
  const proposed = byGroup(grouped).map(({ group, each }) => ({ ...group, ids: each.filter(({ kept }) => kept.verdict.verdict !== "duplicate").map(({ kept }) => kept.id) }));
  return proposed.filter(({ ids }) => ids.length > 0);
}

/** Those of `members`, each in a group, by the group a run put them in. */
const byGroup = (members: readonly Standing[]) =>
  Map.groupBy(members, ({ kept }) => JSON.stringify(kept.group)).values().map((each) => ({ group: each[0]?.kept.group as Group, each })).toArray();

const rankedParts = (group: Group, members: readonly Standing[]) => ({ rank: rankOf(importanceOf(members)), ...partsOf({ group, members, runAt: members[0]?.kept.at ?? 0 }) });

/** Those of `filings` still to be queued, the most important first. */
export const toQueue = (filings: readonly TriageFiling[]): TriageFiling[] =>
  filings.filter(({ key, serves, queuedAt, isQueueDropped }) => key !== undefined && serves && queuedAt === undefined && isQueueDropped !== true)
    .toSorted((a, b) => rankOf(a.importance) - rankOf(b.importance) || a.at - b.at);

/** The start of the UTC day of `now` (ms). */
export const dayStart = (now: number): number => now - (now % DAY_MS);

/** How many of `filings` were set out to be filed, and how many queued, on the UTC day of `now`. */
export function countedToday(filings: readonly TriageFiling[], now: number): Counted {
  const since = dayStart(now);
  return { filed: filings.filter(({ at }) => at >= since).length, queued: filings.filter(({ queuedAt }) => queuedAt !== undefined && queuedAt >= since).length };
}
