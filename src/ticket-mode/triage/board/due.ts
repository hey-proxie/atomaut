// @ts-check
/**
 * Which held notes wait for a verdict, and whether a run is due over them (HEY-675). PURE.
 */
import type { HeldGroup, HeldWhy } from "../../board-filing/held/held.types.ts";
import { heldCounts } from "../../board-filing/into-ticket/counts.ts";
import type { TriageRun, TriageVerdict } from "../../queue-store/triage-runs.types.ts";
import { isClosingVerdict, UNASKED, UNCHECKED } from "../proof.ts";
import type { DueAsk, Waiting } from "./due.types.ts";

const HOUR_MS = 60 * 60 * 1000;

/** How long no run starts after one that spent money and judged no note, in hours: its notes still wait, and would otherwise be paid for again and again. */
const BARREN_HOURS = 24;

/** What a note left to someone else is held for: a person, another board, a rule that gathers it, and the board's own next try. */
const LEFT_OUT: ReadonlySet<HeldWhy> = new Set(["escalation", "moved", "gathered", "retry"]);

/** Whether triage judges a group: workers' findings and writer requests, by the `why` it is held for and its `members`, not the board's own detector items. */
const isJudged = ({ why, members }: HeldGroup): boolean => !LEFT_OUT.has(why) && members.every(({ runKey }) => runKey !== null);

/** Whether `verdict` covers every one of a group's `members` as it is now. */
const isCovering = (verdict: TriageVerdict, { members }: HeldGroup): boolean => members.every(({ id }) => verdict.members.includes(id));

/** Whether `verdict` is yet to be settled: it would close its note and the second reader has not looked, or its proof could not be checked. */
const isUnsettled = ({ verdict }: TriageVerdict): boolean =>
  (isClosingVerdict(verdict) && verdict.secondLook?.answer === "not-run") || [UNASKED, UNCHECKED].some((start) => verdict.refused?.startsWith(start) === true);

/**
 * The held `groups` that wait: never judged (or grown since), and those whose verdict is yet to be settled. With them, the ids of the `verdicts` that no longer stand: their note left the list or grew.
 * @param groups the held filings as groups
 * @param verdicts what earlier runs judged
 */
export function waitingIn(groups: readonly HeldGroup[], verdicts: readonly TriageVerdict[]): Waiting {
  const kept = new Map(verdicts.map((each) => [each.id, each]));
  const judged = groups.filter(isJudged).map((group) => ({ group, verdict: kept.get(group.id) }));
  const standing = new Set(judged.flatMap(({ group, verdict }) => (verdict !== undefined && isCovering(verdict, group) ? group.id : [])));
  return {
    fresh: judged.filter(({ group }) => !standing.has(group.id)).map(({ group }) => group),
    unsettled: judged.filter(({ group, verdict }) => standing.has(group.id) && isUnsettled(verdict as TriageVerdict)).map(({ group }) => group),
    stale: verdicts.filter(({ id }) => !standing.has(id)).map(({ id }) => id),
  };
}

/**
 * Why a run is due, or null when none is. Only a note never judged starts one; those whose verdict is yet to be settled go with it.
 * @param ask the notes never judged, their held entries, the settings, the time, the last run and the idle places
 */
export function dueReason(ask: DueAsk): string | null {
  const { fresh, entries, settings, now, lastRun, idle } = ask;
  const isRested = lastRun === null || now - lastRun.at >= restHours(lastRun, settings.minHoursBetween) * HOUR_MS;
  if (!isRested || fresh.length === 0) return null;
  const ids = new Set(fresh.flatMap(({ members }) => members.map(({ id }) => id)));
  const { seriousSince } = heldCounts(entries.filter(({ id }) => ids.has(id)));
  const hours = seriousSince === null ? 0 : (now - seriousSince) / HOUR_MS;
  if (hours > settings.afterHours) return `a silent failure or defect has waited ${Math.floor(hours)} h`;
  if (fresh.length >= settings.heldNotes) return `${fresh.length} notes are unjudged`;
  return settings.whenIdle && idle > 0 ? `${idle} places are idle and ${fresh.length} notes are unjudged` : null;
}

/** The hours no run starts after a run in `state` that started over `notes` notes and `found` this: `least`, or a day when it finished, spent money and judged none of them. One a hold stopped says nothing of the next. */
function restHours({ state, notes, found }: TriageRun, least: number): number {
  const isBarren = state === "done" && found !== undefined && found.usd > 0 && found.unjudged.length >= notes;
  return isBarren ? Math.max(least, BARREN_HOURS) : least;
}
