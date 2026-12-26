// @ts-check
import { doesBreach } from "./figures.ts";
import type { FigureSpec } from "./figures.types.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { Reading, Watch, Facts } from "./watch.types.ts";

/**
 * A new watch for a ticket the board has not watched. PURE.
 * @param ticket the ticket's key, title, url and origin
 * @param spec the figure the watch reads, null while the ticket names none
 * @param why what is wrong with the ticket's figure line, when there is a problem
 */
export function newWatch(ticket: Pick<Watch, "key" | "title" | "url" | "origin">, spec: FigureSpec | null, why?: string): Watch {
  return { ...ticket, spec, ...(why === undefined ? {} : { why }), state: "open", reads: 0, reopens: 0 };
}

/**
 * Whether a watch's window has closed at `now`.
 * @param watch the watch whose window is read
 * @param spec the figure the watch reads, which sets the window's length
 * @param now the clock at the sweep
 */
const isWindowClosed = (watch: Watch, spec: FigureSpec, now: number): boolean => watch.began !== undefined && now >= watch.began + spec.windowMs;

/**
 * The watch after one sweep. A tracker that could not say whether the ticket is completed changes nothing. A watch with no spec only follows the ticket's state. A watch the board owes a reopen (`breached`, or reopened with its comment or its place on the queue still to do) is the
 * board's to finish: the sweep does it and calls {@link reopened} and {@link reopenStepDone}; it is left as it is here. PURE.
 * @param watch the watch before the sweep
 * @param facts what the sweep read: the clock, the ticket's state, the fix and the figure
 */
export function advance(watch: Watch, facts: Facts): Watch {
  const { completed, now } = facts;
  if (completed === null || doesOweReopen(watch)) return watch;
  if (!completed) return watch.state === "open" ? watch : (watch.state === "watching" ? withoutFixRelease(restarted(watch)) : restarted(watch));
  if (watch.state === "held") return watch;
  const closed: Watch = watch.state === "open" || watch.state === "reopened" ? { ...restarted(watch), state: "watching", closedAt: now } : watch;
  return watch.spec === null ? closed : watched(closed, watch.spec, facts);
}

/**
 * The watch of a ticket that is completed: begun when its fix is installed, read, and breached on the first reading at the threshold or held when the window closes with a reading in it.
 * The figure of the week before the fix reaches this host says nothing about the fix, so the window waits for its release to be installed here.
 * @param watch the watch of a completed ticket
 * @param spec the figure it watches
 * @param facts the sweep's clock, install state and reading
 * @param facts.now the clock at the sweep
 * @param facts.installed whether the fix's release is installed on this host
 * @param facts.read the figure's reading with its readings, null when the board served none
 */
function watched(watch: Watch, spec: FigureSpec, { now, installed, read }: Facts): Watch {
  const began = watch.began ?? (installed ? now : undefined);
  if (began === undefined) return watch;
  const started = watch.began === undefined ? { ...watch, began } : watch;
  if (read === null) return started;
  const reading: Reading = { at: now, value: read.value };
  const counting = counted(started, reading);
  if (doesBreach(read.value, spec)) return { ...counting, state: "breached", breach: { reading, readings: read.readings } };
  return isWindowClosed(counting, spec, now) ? { ...counting, state: "held" } : counting;
}

/**
 * The watch with `reading` counted.
 * @param watch the watch being read
 * @param reading the reading to count
 */
function counted(watch: Watch, reading: Reading): Watch {
  return { ...watch, reads: watch.reads + 1, last: reading, peak: watch.peak === undefined || reading.value > watch.peak.value ? reading : watch.peak };
}

/**
 * The watch with the release noted for its last fix forgotten: a ticket put back to work after it was completed has a new fix to come, and the release noted for the old one says nothing of it.
 * @param watch the watch whose release note is forgotten
 */
function withoutFixRelease(watch: Watch): Watch {
  const rest = withoutKeys(watch, "releaseAtFix");
  return rest;
}

/**
 * The watch with its window thrown away: the ticket is at work again, and the watch begins at its next close.
 * A ticket that leaves completed was put back to work by a person or by the board's own reopen, not by the watch.
 * @param watch the watch whose window is thrown away
 */
function restarted(watch: Watch): Watch {
  const rest = withoutKeys(watch, "closedAt", "began", "last", "peak", "breach", "closeTakenForFix");
  return { ...rest, state: "open", reads: 0 };
}

/**
 * The watch with the ticket moved out of its completed state at `now`: reopened, with its comment and its place on the queue still to do. PURE.
 * @param watch the watch of the reopened ticket
 * @param now the clock at the reopen
 */
export function reopened(watch: Watch, now: number): Watch {
  const rest = withoutKeys(watch, "releaseAtFix", "closeTakenForFix");
  return { ...rest, state: "reopened", reopens: watch.reopens + 1, reopenedAt: now, commented: false, queued: false };
}

/**
 * The watch with a step of its reopen done. PURE.
 * @param watch the watch whose reopen is under way
 * @param step the step that is done: the comment or the place on the queue
 */
export const reopenStepDone = (watch: Watch, step: "commented" | "queued"): Watch => ({ ...watch, [step]: true });

/**
 * Whether the board still owes a breached ticket something: its reopen, the comment with the readings, or its place on the queue.
 * @param watch the watch to check
 */
export const doesOweReopen = (watch: Watch): boolean => watch.state === "breached" || (watch.state === "reopened" && (watch.commented !== true || watch.queued !== true));

