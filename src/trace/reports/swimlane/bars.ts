/**
 * The bars of a row: one per turn, order, check-run, queue entry, review and compaction.
 */
import type { TraceEvent } from "../../store.ts";
import { COST_DECIMALS, short } from "./figure-text.ts";
import { CI_LANE, GATE, laneOf, QUEUE_LANE } from "./lanes.ts";
import type { Bar, Repeat } from "./row-model.types.ts";

/**
 * A turn's span is the store's inferred wall-clock time before its end.
 * @param turn the turn event, as the store holds it
 * @returns null when the session has no lane
 */
export function turnBar(turn: TraceEvent): Bar | null {
  const lane = laneOf(turn.session);
  if (lane === null) return null;
  const span = Math.max(0, turn.wallClockMs ?? 0);
  const cost = typeof turn.costUsd === "number" ? `$${turn.costUsd.toFixed(COST_DECIMALS)}` : "$?";
  const cause = turn.cause ?? "no order recorded";
  const model = turn.model ?? "model unknown";
  return { id: turn.id, lane, kind: "turn", from: turn.at - span, to: turn.at, costUsd: turn.costUsd ?? undefined, cause, model, text: `${cost} ${cause} ${model}`,
    ...(((turn.wallClockMs ?? null) === null) && { note: "no duration recorded: drawn as a tick" }) };
}

export function orderBar(wake: TraceEvent, repeats: Repeat[]): Bar {
  const key = wake.causeKey ?? wake.cause ?? "an order";
  const repeat = repeats.find((one) => one.kind === "re-wake with the same cause key" && one.at === wake.at && one.summary === `${wake.session}: ${wake.causeKey}`);
  return { id: wake.id, lane: GATE, kind: "order", from: wake.at, to: wake.at, cause: key, text: `order ${key} to ${wake.session}`, ...(repeat && { repeat }) };
}

/**
 * One bar per check-run, a run seen twice (running, then done) once, as the waterfall counts it.
 * @param events the row's events, in time order
 * @param now the reading's time, which an open run extends to
 * @param repeats the repeats the waterfall found in the row
 */
export function ciBars(events: TraceEvent[], now: number, repeats: Repeat[]): Bar[] {
  const runs: Map<string, TraceEvent> = new Map();
  for (const run of events) {
    const key = `${run.pr}\t${run.headSha}\t${run.name}\t${run.startedAt}`;
    if (run.kind === "ci_run" && doesReplaceHeld(runs.get(key), run)) runs.set(key, run);
  }
  return runs.values().map((run): Bar => {
    const from = run.startedAt ?? run.at;
    const repeat = repeats.find((one) => one.kind === "CI re-run at the same head" && one.at === from);
    return { id: run.id, lane: CI_LANE, kind: "ci", from, to: run.completedAt ?? now, text: `${run.name} ${run.state ?? "running"} at ${short(run.headSha ?? null)}`, ...(repeat && { repeat }) };
  }).toArray();
}

/**
 * Whether `run` replaces what the map holds for its key: nothing is held for it yet, or the run has completed
 * and so is the one to keep of a run seen twice. PURE.
 * @param held the run the map holds for this key, when it holds one
 * @param run the run just read
 * @returns whether the run replaces what is held
 */
function doesReplaceHeld(held: TraceEvent | undefined, run: TraceEvent): boolean {
  return held === undefined || run.completedAt !== undefined;
}

/**
 * Each queue entry, add to its exit (or the merge, or the reading).
 * @param events the row's events, in time order
 * @param now the reading's time, which an entry still queued runs to
 * @param repeats the repeats the waterfall found in the row
 */
export function queueBars(events: TraceEvent[], now: number, repeats: Repeat[]): Bar[] {
  const exits = events.filter((event) => event.kind === "removed_from_merge_queue" || event.kind === "merged").toSorted((a, b) => a.at - b.at);
  return events.filter((event) => event.kind === "added_to_merge_queue").map((add) => {
    const exit = exits.find((event) => event.at >= add.at && event.pr === add.pr);
    const how = exit === undefined ? "still queued" : (exit.kind === "merged" || exit.outcome === "merged" ? "merged" : "ejected");
    const repeat = repeats.find((one) => one.kind === "re-queue at the same head" && one.at === add.at);
    return { id: add.id, lane: QUEUE_LANE, kind: "queue", from: add.at, to: exit?.at ?? now, text: `#${add.pr} in the merge queue: ${how}`, ...(repeat && { repeat }) };
  });
}

/**
 * A review is a tick on its pull request's reviewer lane.
 * @param events the row's events, in time order
 * @param repeats the repeats the waterfall found in the row
 */
export function reviewBars(events: TraceEvent[], repeats: Repeat[]): Bar[] {
  return events.filter((event) => event.kind === "reviewed").map((review) => {
    const repeat = repeats.find((one) => one.kind === "second review at the same head" && one.at === review.at);
    return { id: review.id, lane: `reviewer-${review.pr}`, kind: "review", from: review.at, to: review.at, text: `review ${review.state} by ${review.actor ?? null} at head ${short(review.headSha ?? null)}`, ...(repeat && { repeat }) };
  });
}

export function compactionBars(events: TraceEvent[], repeats: Repeat[]): Bar[] {
  return events.filter((event) => event.kind === "compaction" && laneOf(event.session) !== null).map((event) => {
    const repeat = repeats.find((one) => one.kind === "compaction" && one.at === event.at && one.summary.startsWith(`${event.session} `));
    return { id: event.id, lane: laneOf(event.session) as string, kind: "compaction", from: event.at, to: event.at, text: `${event.session} compacted its window`, ...(repeat && { repeat }) };
  });
}
