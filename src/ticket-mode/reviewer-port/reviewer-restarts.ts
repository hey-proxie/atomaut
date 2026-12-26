// @ts-check
import type { HeadRestarts, ReviewerFigures, ReviewerStart } from "./reviewer-restarts.types.ts";

/** How far back the restart figures look, in ms. */
export const RESTART_WINDOW_MS = 3_600_000;

/** Adds `start` to `starts`, the pool's record, in place, and drops from it every start the window has passed by `start.at`, so the record never holds more than an hour of starts. */
export function recordStart(starts: ReviewerStart[], start: ReviewerStart): void {
  const kept = inWindow(starts, start.at);
  starts.splice(0, starts.length, ...kept, start);
}

/** The reviewer figures of `starts` at `now`, over the last {@link RESTART_WINDOW_MS}. PURE. */
export function reviewerRestartFigures(starts: readonly ReviewerStart[], now: number): ReviewerFigures {
  const recent = inWindow(starts, now);
  const heads = restartsPerHead(recent);
  return { starts: recent.length, restarts: heads.reduce((sum, { restarts }) => sum + restarts, 0), heads };
}

/** The `starts` still inside the window at `now`. PURE. */
const inWindow = (starts: readonly ReviewerStart[], now: number): ReviewerStart[] => starts.filter(({ at }) => now - at < RESTART_WINDOW_MS);

/** How many of `starts` were restarts, by head, for the heads with any: the most restarted first, then by key. PURE. */
function restartsPerHead(starts: readonly ReviewerStart[]): HeadRestarts[] {
  const perHead = new Map<string, number>();
  for (const { key, restart } of starts) if (restart) perHead.set(key, (perHead.get(key) ?? 0) + 1);
  return [...perHead].map(([key, restarts]) => ({ key, restarts })).toSorted((a, b) => b.restarts - a.restarts || a.key.localeCompare(b.key));
}

/** Whether `value`, as read back from the memory file, is a well-formed start. PURE. */
export function isReviewerStart(value: unknown): value is ReviewerStart {
  const start = value as ReviewerStart;
  return value !== null && typeof value === "object" && typeof start.key === "string" && Number.isFinite(start.at) && typeof start.restart === "boolean";
}
