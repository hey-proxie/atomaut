// @ts-check
/**
 * The restart an answered `/api/health` calls for, or why none: a fill pass that stopped completing, or queued runs that could start and do not.
 */
import type { HealthFigures } from "../instance-health/health-figures.types.ts";
import { NO_START_MS, noStartForMs } from "../instance-health/no-start.ts";
import type { AnsweredHealth, Verdict } from "../watchdog.types.ts";

/** No `fill()` pass has completed for this long, in ms. */
export const NO_FILL_MS = 5 * 60_000;

/** A restart is held back while a run has been starting for less than this, in ms: its agent is not open yet, so a restart in that moment finds nothing of it in herdr. */
export const STARTING_GRACE_MS = 2 * 60_000;

const minutes = (ms: number): string => `${(ms / 60_000).toFixed(1)} min`;

export const leave = (note: string, unansweredSince: number | null = null): Verdict => ({ act: "none", unansweredSince, note });

/**
 * The restart the figures call for, or none. PURE. The figures freeze while the board's thread is held, so the snapshot's age is added to every time-since figure. A figure with no pass yet is as old as the instance, so a young instance is not restarted for it. A restart does not mend a hold the board sets on purpose: it only drops the hold.
 *
 * @param health what `/api/health` answered: the snapshot's age and the figures
 */
export function judgeFigures(health: AnsweredHealth): Verdict {
  const { figures, boardSnapshotAgeMs: age } = health;
  const fillAge = fillAgeOf(figures, age);
  const stalled = noStartForMs(figures.runs, figures.uptimeMs);
  const startAge = stalled === null ? null : stalled + age;
  const reason = fillAge > NO_FILL_MS ? "no-fill" as const : (startAge !== null && startAge > NO_START_MS ? "no-start" as const : null);
  if (reason === null) return leave(waitingNote(figures, age) ?? "healthy");
  return holdVerdictOf(figures, age, reason) ?? restartVerdict(figures, age, reason);
}

function fillAgeOf(figures: HealthFigures, age: number): number {
  return (figures.fill.sinceLastCompletedMs ?? figures.uptimeMs) + age;
}

function holdVerdictOf(figures: HealthFigures, age: number, reason: "no-fill" | "no-start"): Verdict | null {
  const holding = startingHold(figures, age);
  if (holding !== null) return leave(`would restart (${reason}), but ${holding}`);
  const onPurpose = boardHold(figures);
  if (reason === "no-start" && onPurpose !== null) return leave(`would restart (no-start), but the board holds starts on purpose: ${onPurpose}`);
  return null;
}

function restartVerdict(figures: HealthFigures, age: number, reason: "no-fill" | "no-start"): Verdict {
  if (reason === "no-fill") {
    const early = figures.fill.lastEarlyReturn;
    return { act: "restart", reason, detail: `no fill() pass has completed for ${minutes(fillAgeOf(figures, age))}${early === null ? "" : `; the last returned early: ${early.reason}`}` };
  }
  return { act: "restart", reason, detail: stallDetail(figures.runs, sinceStartMs(figures, age), age) };
}

/** Ms since a run last started, as old as the instance when none has, and as old as the snapshot's `age` on top: what `figures` say of the time nothing has started. PURE. */
function sinceStartMs(figures: HealthFigures, age: number): number {
  return Math.min(figures.runs.sinceLastStartMs ?? Infinity, figures.uptimeMs) + age;
}

/** The `no-start` restart's detail of `runs`: the queued runs, how long they have been startable (`startableForMs`, plus the snapshot's `age`; an instance from before HEY-49 does not say), the free slots and `sinceStartMs`. PURE. */
function stallDetail(runs: HealthFigures["runs"], sinceStartMs: number, age: number): string {
  const { startable, freeSlots, startableForMs } = runs;
  const queued = `${startable} queued run${startable === 1 ? "" : "s"}`;
  const could = startableForMs === undefined ? "could start" : `${startable === 1 ? "has" : "have"} been startable for ${minutes(startableForMs + age)}`;
  return `${queued} ${could}, ${freeSlots} slot${freeSlots === 1 ? " is" : "s are"} free, and nothing has started for ${minutes(sinceStartMs)}`;
}

/** Why the watchdog leaves alone a board whose queued runs all wait and nothing has started for over `NO_START_MS` (`figures`, aged by the snapshot's `age`), or null (HEY-49). PURE. */
function waitingNote(figures: HealthFigures, age: number): string | null {
  const sinceStart = sinceStartMs(figures, age);
  if (!isOnlyWaitingRuns(figures) || sinceStart <= NO_START_MS) return null;
  const { queued = 0, freeSlots } = figures.runs;
  return `would not restart (no-start): ${queued} queued run${queued === 1 ? " waits" : "s wait"} and none could start (each waits on a blocker, its files, a read or a hold), ${freeSlots} slot${freeSlots === 1 ? " is" : "s are"} free, and nothing has started for ${minutes(sinceStart)}`;
}

/** Whether the `figures` say queued runs wait while slots are free and none could start, and the board holds nothing on purpose (HEY-49). PURE. */
function isOnlyWaitingRuns(figures: HealthFigures): boolean {
  const { queued = 0, startable, freeSlots } = figures.runs;
  return queued > 0 && startable === 0 && freeSlots > 0 && boardHold(figures) === null;
}

/**
 * What a stall of the figures costs the restart: the runs still starting, which it waits for. PURE.
 *
 * @param figures the health figures
 * @param figures.runs the run figures, which say how many runs are starting
 * @param age how old the snapshot is, in ms
 */
function startingHold({ runs }: HealthFigures, age: number): string | null {
  if (runs.starting === 0 || runs.oldestStartingMs === null || runs.oldestStartingMs + age >= STARTING_GRACE_MS) return null;
  return `${runs.starting} run${runs.starting === 1 ? " is" : "s are"} still starting`;
}

/**
 * Why the board starts nothing on purpose, as its figures say, or null: a figure that is missing (an instance from before it), empty or not a string reads as no hold. PURE.
 *
 * @param figures the health figures
 * @param figures.runs the run figures, which carry the board's hold
 */
function boardHold({ runs }: HealthFigures): string | null {
  const holding: unknown = runs.holding;
  return typeof holding === "string" && holding !== "" ? holding : null;
}
