// @ts-check
/** Like the rest of `board-view/`, it is sent to the browser as one script with its relative imports dropped. */
import { clockOf } from "../run-view/update-banner.ts";
import type { PartlyTimedWait, TimedWait } from "./wait-deadline.types.ts";

/** How long a run waiting on background work may sit idle past its `working` outcome, when the outcome gives no `until`: three hours. */
export const BACKGROUND_WAIT_MS = 3 * 60 * 60_000;

/**
 * The time (ms) a waiting note's wait ends: the `until` its outcome gave, whatever it is, or {@link BACKGROUND_WAIT_MS} after the outcome file was written, so a newer outcome starts it again. It has no side effects.
 * @param wait the waiting note's times
 * @param wait.at when the outcome file was written, in ms
 * @param wait.until the time the outcome gave, when it gave one
 */
export const deadlineOf = ({ at, until }: TimedWait): number => until ?? at + BACKGROUND_WAIT_MS;

/**
 * When a waiting note's wait ends, as the card says it, `, until 16:30`: the `until` its outcome gave, else three hours after it ({@link deadlineOf}); nothing when the note has no time. A wait past its deadline still says when it was due. It has no side effects.
 * @param note the waiting note, with `at`, when its outcome was written, and `until`, the time the outcome gave
 */
export function untilOf(note: PartlyTimedWait): string {
  if (note.at === undefined && note.until === undefined) return "";
  return `, until ${clockOf(deadlineOf({ at: note.at ?? 0, until: note.until }))}`;
}
