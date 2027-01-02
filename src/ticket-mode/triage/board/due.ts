// @ts-check
/**
 * Which held notes wait for a verdict, and whether a run is due over them (HEY-675). PURE.
 */
import type { HeldGroup } from "../../board-filing/held/held.types.ts";
import { heldCounts } from "../../board-filing/into-ticket/counts.ts";
import type { TriageRun, TriageVerdict } from "../../queue-store/triage-runs.types.ts";
import { isClosingVerdict, UNASKED, UNCHECKED } from "../proof.ts";
import { isTooOldToClose } from "./closing-age.ts";
import type { DueAsk, Waiting } from "./due.types.ts";
import { isCovering, isJudged } from "./standing.ts";

const HOUR_MS = 60 * 60 * 1000;

/** How long no run starts after one that spent money and judged no note, in hours: its notes still wait, and would otherwise be paid for again and again. */
const BARREN_HOURS = 24;

/** Whether `verdict` is yet to be settled at `now`: it would close its note and the second reader has not looked or it is `at` a time too long ago, or its proof could not be checked. */
const isUnsettled = ({ at, verdict }: TriageVerdict, now: number): boolean =>
  (isClosingVerdict(verdict) && (verdict.secondLook?.answer === "not-run" || isTooOldToClose(at, now))) || [UNASKED, UNCHECKED].some((start) => verdict.refused?.startsWith(start) === true);

/** Whether an unsure note is still to have its second try: its `verdict` is unsure, the judge said in `settledBy` what would settle it, and it has had none (`isRetried`). */
const isToRetry = ({ verdict: { verdict, settledBy }, isRetried }: TriageVerdict): boolean => verdict === "unsure" && settledBy !== undefined && isRetried !== true;

/**
 * The held `groups` that wait: never judged (or grown since), those whose verdict is yet to be settled, and the unsure ones with a second try to come. With them, the ids of the `verdicts` that no longer stand: their note
 * left the list or grew. The verdict of a closed note is kept, and that of one a person opened again while it is held.
 * @param groups the held filings as groups
 * @param verdicts what earlier runs judged
 * @param now the time (ms)
 */
export function waitingIn(groups: readonly HeldGroup[], verdicts: readonly TriageVerdict[], now: number): Waiting {
  const kept = new Map(verdicts.map((each) => [each.id, each]));
  const judged = groups.filter(isJudged).map((group) => ({ group, verdict: kept.get(group.id) }));
  const standing = judged.flatMap(({ group, verdict }) => (verdict !== undefined && isCovering(verdict, group) ? { group, verdict } : []));
  const covered = new Set(standing.map(({ group }) => group.id));
  return {
    fresh: judged.filter(({ group }) => !covered.has(group.id)).map(({ group }) => group),
    unsettled: standing.filter(({ verdict }) => isUnsettled(verdict, now)).map(({ group }) => group),
    retrying: standing.filter(({ verdict }) => isToRetry(verdict)).map(({ group }) => group),
    stale: staleIn(verdicts, covered, groups),
  };
}

/** The ids of the `verdicts` that no longer stand over `groups`, of which those `covered` do. */
function staleIn(verdicts: readonly TriageVerdict[], covered: ReadonlySet<string>, groups: readonly HeldGroup[]): string[] {
  const held = new Set(groups.flatMap(({ members }) => members.map(({ id }) => id)));
  const isKept = ({ id, members, closed, reopened }: TriageVerdict): boolean => covered.has(id) || closed !== undefined || (reopened !== undefined && members.some((member) => held.has(member)));
  return verdicts.filter((each) => !isKept(each)).map(({ id }) => id);
}

/**
 * Why a run is due over the notes that wait, or null when none is.
 * @param ask the notes never judged or with a second try to come, their held entries, the settings, the time, the last run and the idle places
 */
export function dueReason(ask: DueAsk): string | null {
  const { waiting, entries, settings, now, lastRun, idle } = ask;
  if (!isRested(lastRun, now, settings.minHoursBetween) || waiting.length === 0) return null;
  const ids = new Set(waiting.flatMap(({ members }) => members.map(({ id }) => id)));
  const { seriousSince } = heldCounts(entries.filter(({ id }) => ids.has(id)));
  const hours = seriousSince === null ? 0 : (now - seriousSince) / HOUR_MS;
  if (hours > settings.afterHours) return `a silent failure or defect has waited ${Math.floor(hours)} h`;
  if (waiting.length >= settings.heldNotes) return `${waiting.length} notes are unjudged`;
  return settings.whenIdle && idle > 0 ? `${idle} places are idle and ${waiting.length} notes are unjudged` : null;
}

/**
 * Whether the least time between two runs has passed at `now` since `lastRun`: `least` hours, or a day after one that finished, spent money and judged no note. One a hold stopped says nothing of the next.
 * @param lastRun the last run, or null
 * @param now the time (ms)
 * @param least `minHoursBetween`
 */
export function isRested(lastRun: TriageRun | null, now: number, least: number): boolean {
  if (lastRun === null) return true;
  const { at, state, notes, found } = lastRun;
  const isBarren = state === "done" && found !== undefined && found.usd > 0 && found.unjudged.length >= notes;
  return now - at >= (isBarren ? Math.max(least, BARREN_HOURS) : least) * HOUR_MS;
}
