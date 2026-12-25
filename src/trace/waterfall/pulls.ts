/**
 * What one row's events say about its pull requests, read into the shape the waterfall needs.
 */
import type { TraceEvent } from "../store.ts";
import { type Context, type Pull } from "./index.types.ts";

export const byTime = (a: TraceEvent, b: TraceEvent) => a.at - b.at || (a.seq ?? 0) - (b.seq ?? 0) || a.id.localeCompare(b.id);

export function contextOf(events: TraceEvent[], now: number): Context {
  const sorted = events.filter((event) => event.kind !== "gh_call").toSorted(byTime);
  const github = sorted.filter((event) => event.source === "github");
  const numbers = [...new Set(github.flatMap((event) => (typeof event.pr === "number" ? [event.pr] : [])))].toSorted((a, b) => a - b);
  const closes = github.filter((event) => event.kind === "closed");
  return {
    events: sorted, now, turns: sorted.filter((event) => event.kind === "turn"), wakes: sorted.filter((event) => event.kind === "wake"),
    filed: github.find((event) => event.kind === "filed"), claim: github.find((event) => event.kind === "claimed"),
    pulls: numbers.map((number) => pullOf(number, github.filter((event) => event.pr === number))),
    rowClosed: closes.filter((event) => event.row !== null), stop: closes.length === 0 ? null : Math.max(...closes.map((event) => event.at)),
  };
}

/**
 * Everything one pull request's events say, in the order the waterfall needs them. A check-run is in the store once per STATUS it was seen in, so a run seen going and seen done is
 * one run: the copy with a completion wins.
 * @param number the pull request's number
 * @param events the github events of this pull request, in time order
 */
function pullOf(number: number, events: TraceEvent[]): Pull {
  const of = (kind: string) => events.filter((event) => event.kind === kind);
  const runs: Map<string, TraceEvent> = new Map();
  for (const run of of("ci_run")) {
    const key = `${run.headSha}\t${run.name}\t${run.startedAt}`;
    if (doesReplaceSeen(runs.get(key), run)) runs.set(key, run);
  }
  return {
    number, opened: of("opened")[0], ready: of("ready_for_review")[0], heads: of("head_moved"), reviews: of("reviewed"), adds: of("added_to_merge_queue"),
    removes: of("removed_from_merge_queue"), ci: runs.values().toArray().toSorted((a, b) => (a.startedAt ?? a.at) - (b.startedAt ?? b.at)), merged: of("merged")[0], closed: of("closed")[0],
  };
}

/**
 * Whether `run` replaces what the map holds for its key: nothing is held for it yet, or the run has completed
 * and so is the one to keep of a run seen twice. PURE.
 * @param held the run the map holds for this key, when it holds one
 * @param run the run just read
 * @returns whether the run replaces what is held
 */
function doesReplaceSeen(held: TraceEvent | undefined, run: TraceEvent): boolean {
  return held === undefined || (run.completedAt !== null && run.completedAt !== undefined);
}

/**
 * `at`: the head the pull request had at a time: the latest push, review or check-run seen by then
 * @param pull the pull request
 * @param at the time to read the head at
 */
export function headAt(pull: Pull, at: number): string | null {
  const seen = [...pull.heads.map((event) => ({ at: event.at, sha: event.headSha })), ...pull.reviews.map((event) => ({ at: event.at, sha: event.headSha })),
    ...pull.ci.map((event) => ({ at: event.startedAt ?? event.at, sha: event.headSha }))]
    .filter((entry) => entry.sha && entry.at <= at).toSorted((a, b) => a.at - b.at);
  return seen.at(-1)?.sha ?? null;
}

/**
 * The review's own id, which is in the event id (`gh:<repo>#<n>:reviewed:<id>:<sha>`).
 * @param review the review event
 */
export const reviewIdOf = (review: TraceEvent) => /:reviewed:(\d+):/.exec(review.id)?.[1] ?? review.id;
