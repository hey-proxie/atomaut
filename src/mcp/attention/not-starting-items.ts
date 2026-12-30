/** The board's own item when it starts nothing: paused, holding every queued run, or stalled. */
import { NO_START_MS, noStartForMs } from "../../ticket-mode/instance-health/no-start.ts";
import type { HealthRead, QueueRead } from "../board/board-reads.types.ts";
import type { AttentionItem } from "../needs-attention.types.ts";
import type { RunFigures, StartingStall } from "./not-starting-items.types.ts";
import { MINUTE_MS, STUCK_MINUTES } from "./stuck-limit.ts";

/**
 * Whether no run has started for {@link STUCK_MINUTES}, or none ever has. PURE.
 * @param runs the run figures from the board's health read
 */
const hasStartedNothingLately = (runs: RunFigures): boolean => runs.sinceLastStartMs === null || runs.sinceLastStartMs > STUCK_MINUTES * MINUTE_MS;

/**
 * How long the board's hold has stood, in ms: the figure the board serves, or, from an instance older than A11-473 that does not serve it, the time since the last start, which a hold cannot outlast (null: no run
 * has started since the board began). PURE.
 * @param runs the run figures from the board's health read
 */
const holdAgeMs = (runs: RunFigures): number | null => (typeof runs.holdingForMs === "number" ? runs.holdingForMs : runs.sinceLastStartMs);

/**
 * Whether the board holds every queued run on purpose, and has for longer than the watchdog's no-start window. PURE.
 * @param runs the run figures from the board's health read
 */
const isHeldPastWindow = (runs: RunFigures): boolean => {
  if (!runs.holding) return false;
  const held = holdAgeMs(runs);
  return held === null || held > NO_START_MS;
};

/**
 * Whether a paused board holds queued runs and has started nothing lately (or its figures are unread). PURE.
 * @param queue the board's queue read
 * @param queued how many queued runs there are
 * @param runs the run figures, or undefined when the health read has none
 */
const isPausedWithWork = (queue: QueueRead, queued: number, runs: RunFigures | undefined): boolean =>
  queue.paused === true && queued > 0 && (runs === undefined || hasStartedNothingLately(runs));

/**
 * The board itself when it starts nothing: a paused board with queued runs, since it starts nothing until it is unpaused; a board that holds every queued run on purpose for longer than the watchdog's no-start window
 * ({@link holdItems}, A11-473); or one that could start a run and has started none for long enough ({@link stallOf}). PURE.
 * A paused queue is listed only by the paused item, so it is never listed twice; a hold with nothing queued, such as an update draining an idle board, holds back no run.
 * @param queue the board's queue read
 * @param health the health read, or null when it could not be read
 */
export function notStartingItems(queue: QueueRead, health: HealthRead | null): AttentionItem[] {
  const runs = health?.figures?.runs;
  const queued = queue.entries.filter(({ phase }) => phase === "queued").length;
  if (isPausedWithWork(queue, queued, runs)) {
    return [{ kind: "not-starting", key: null, reason: `the board is paused with ${queued} queued run${queued === 1 ? "" : "s"}`, since: holdBegan(health), act: "unpause()" }];
  }
  if (runs === undefined) return [];
  if (queue.paused !== true && queued > 0 && isHeldPastWindow(runs)) return holdItems(runs, health);
  const stall = stallOf(runs, health);
  return stall === null ? [] : stuckStartItem(runs, stall, health);
}

const RESTARTS_A_STALL = "the watchdog restarts a board that starts nothing";
const RESTARTS_ONLY_AN_UNBROKEN_STALL = `the watchdog restarts a board only for a run that stays startable for ${NO_START_MS / MINUTE_MS} min; board_status says what holds each queued run`;

/**
 * The stall in starting to be listed from `runs`, else null: the stall as the watchdog counts it ({@link noStartForMs}, with the uptime in `health`) once it passes {@link STUCK_MINUTES}, or
 * the time since the last start when {@link isRestartUnhelpful}, or else the startable time in all when it is a {@link stallThatComesAndGoes}. PURE.
 */
function stallOf(runs: RunFigures, health: HealthRead | null): StartingStall | null {
  const counted = noStartForMs(runs, health?.figures?.uptimeMs);
  if (counted !== null && counted > STUCK_MINUTES * MINUTE_MS) return { words: startlessFor(counted), action: RESTARTS_A_STALL };
  return isRestartUnhelpful(runs, health) ? { words: startlessSinceRestart(runs), action: RESTARTS_A_STALL } : stallThatComesAndGoes(runs);
}

/** `ms` as the item says how long nothing has started. PURE. */
const startlessFor = (ms: number): string => `no run has started for ${Math.round(ms / MINUTE_MS)} min`;

/** How long nothing has started by `runs`, on a board the watchdog restarted, as the item says it. PURE. */
const startlessSinceRestart = (runs: RunFigures): string => (runs.sinceLastStartMs === null ? "no run has started, although the watchdog restarted the board" : startlessFor(runs.sinceLastStartMs));

/** Whether a run of `runs` could start now and none has for more than {@link STUCK_MINUTES}. PURE. */
const isStartingStalled = (runs: RunFigures): boolean => runs.startable > 0 && runs.freeSlots > 0 && hasStartedNothingLately(runs);

/**
 * The stall of a board whose queued runs, by `runs`, are startable only now and then: {@link isStartingStalled}, and they could start for more than {@link STUCK_MINUTES} in all since the last start. Each gap
 * resets what {@link noStartForMs} counts from, so neither it nor the watchdog ever gets there (HEY-271). Null otherwise, and from an instance that serves no total. PURE.
 */
function stallThatComesAndGoes(runs: RunFigures): StartingStall | null {
  const inAllMs = runs.startableInAllMs ?? 0;
  if (!isStartingStalled(runs) || inAllMs <= STUCK_MINUTES * MINUTE_MS) return null;
  return { words: `no run has started, although runs could for ${Math.round(inAllMs / MINUTE_MS)} min in all`, action: RESTARTS_ONLY_AN_UNBROKEN_STALL };
}

/**
 * Whether {@link isStartingStalled} of `runs`, and `health` says the watchdog restarted the board for `no-start` lately ({@link hasRestartedForNoStartLately}). Each restart resets what
 * {@link noStartForMs} counts from, and the watchdog restarts again before that count reaches the item's limit, so restarts that do not help would otherwise never be listed (HEY-251). PURE.
 */
const isRestartUnhelpful = (runs: RunFigures, health: HealthRead | null): boolean => isStartingStalled(runs) && hasRestartedForNoStartLately(health);

/**
 * Whether the last restart `health` records was for `no-start`, less than {@link STUCK_MINUTES} ago, so that an old one does not list a run queued just now (HEY-259). Where nothing has started for longer than that, such a
 * restart is also later than the last start. PURE.
 */
function hasRestartedForNoStartLately(health: HealthRead | null): boolean {
  const last = health?.watchdog?.last;
  const at = health?.figures?.at;
  if (at === undefined || last?.reason !== "no-start") return false;
  return at - last.at < STUCK_MINUTES * MINUTE_MS;
}

/**
 * The board's one item for a stall in starting: the queued runs it would start, the slots free, and how long nothing has started, with why the board has no action and the hold's reason where the board says it holds. PURE.
 * @param runs the run figures
 * @param stall the stall, from {@link stallOf}
 * @param health the health read
 * @returns the one item
 */
function stuckStartItem(runs: RunFigures, stall: StartingStall, health: HealthRead | null): AttentionItem[] {
  const why = runs.holding ?? health?.figures?.fill.lastEarlyReturn?.reason ?? null;
  return [{ kind: "not-starting", key: null, reason: `${runs.startable} queued run${runs.startable === 1 ? "" : "s"} could start and ${runs.freeSlots} slot${runs.freeSlots === 1 ? " is" : "s are"} free, but ${stall.words}`,
    since: null, act: `no board action: ${stall.action}${why === null ? "" : `; it holds because ${why}`}` }];
}

/**
 * When the board's hold began, in ms, when the board says how long it has stood; else null. PURE.
 * @param health the health read, or null when it could not be read
 */
function holdBegan(health: HealthRead | null): number | null {
  const figures = health?.figures;
  const held = figures?.runs.holdingForMs;
  return figures === undefined || figures === null || typeof held !== "number" ? null : figures.at - held;
}

/**
 * The board's one item for a hold of every queued run that has lasted past the watchdog's window, with the hold's reason and how long. PURE.
 * @param runs the run figures from the board's health read
 * @param health the health read, or null when it could not be read
 */
function holdItems(runs: RunFigures, health: HealthRead | null): AttentionItem[] {
  const held = holdAgeMs(runs);
  const minutes = held === null ? "since the board began" : `for ${Math.round(held / MINUTE_MS)} min`;
  return [{ kind: "not-starting", key: null, reason: `the board holds every queued run on purpose: ${runs.holding}, ${minutes}`, since: holdBegan(health),
    act: "no board action: the board starts them once this hold ends" }];
}
