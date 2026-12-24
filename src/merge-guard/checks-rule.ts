#!/usr/bin/env node
// @ts-check

/** A concluded context that does not block a merge. `skipped` is a path filter declining, not a failure. */
export const SATISFIED = new Set(["success", "skipped", "neutral"]);

/**
 * A CANCELLED RUN REACHED NO VERDICT, so it is a WAIT rather than a failure -- #1007.
 *
 * MEASURED on #1005 at 2026-09-11T23:14Z, and it cost two claims in one hour. `gh pr ready` triggers CI,
 * `cancel-in-progress` kills the run already going, and the cancelled run's `gate` job leaves a check-run
 * whose conclusion is `cancelled`. That was the NEWEST `gate` on the head -- the replacement run's had not
 * reported yet -- so #902's newest-per-name rule was working exactly as designed and could not help:
 *
 *     newest per name: … gate=completed/cancelled, ts / run=in_progress/null …
 *     REASONS:         ["STILL RUNNING: ts / run…", "FAILING: gate (cancelled)."]
 *
 * `row-claim` turned that into "RED (a required check is failing)" and refused the author's next claim,
 * while `gh pr checks` on the same PR showed 6 success, 8 skipped, 1 in progress and NO failure -- it does
 * not list a cancelled check-run at all. Two tools, two answers, and the one an engineer reaches for first
 * is the one that hides it.
 *
 * NOT `SATISFIED`, WHICH IS THE TEMPTING WRONG FIX AND STRICTLY WORSE THAN THE BUG. Putting `cancelled`
 * beside `success` would let a merge proceed on a required context that never decided anything. The
 * distinction this module's own header draws is the one that matters: never-ran, still-running and failing
 * are different states because each sends the reader to a different fix. A cancelled context sends them
 * where a still-running one does -- ask again, the replacement run is already going -- so it is reported
 * under that sentence, with its own reason attached so nobody mistakes it for a job still in flight.
 *
 * `ci.yml`'s `gate` already carries the matching half (`if: always() && !cancelled()`, #902): a superseded
 * run should report nothing rather than a red. This is that same ruling applied to the READER, for the
 * cancelled conclusions already sitting on heads.
 *
 * Other readers import it, so two predicates cannot disagree about the string `cancelled`.
 */
export const NO_VERDICT = "cancelled";

/**
 * Each state gets its own sentence, since each sends the reader to a different fix.
 * A missing required context is joined to the wait sentence when another run is still going, because a needs-gated aggregate such as `gate` reports last.
 * It is joined rather than given a sentence of its own, because reason-kind.ts classifies sentences by prefix and an unmatched one reads UNCLASSIFIED without any error.
 * The armed-merge lookup calls this same function to decide green, so there is one reading of a green pull request.
 * The predicate is spelled out because `filter(Boolean)` does not narrow the type to `string[]`.
 * @param pr the pull request whose checks are read
 * @param pr.headRefOid the head commit the runs belong to
 * @param required the contexts that must run and conclude
 * @param runs every check run on the head, superseded ones included
 */
export function checkReasons(pr: { headRefOid: string; }, required: string[], runs: { id?: number; name: string; status: string; conclusion: string | null; }[]): string[] {
  if (runs.length === 0) return [noRunsReason(pr.headRefOid)];
  const latest = newestPerName(runs);
  const { neverRan, unfinished } = outstandingContexts(required, latest);
  const failing = failingRuns(latest);

  return [
    neverRan.length > 0 && neverRanReason(neverRan),
    unfinished.length > 0 && `STILL RUNNING: ${unfinished.join(", ")}. Not a refusal forever — ask again.`,
    failing.length > 0 && `FAILING: ${failing.join(", ")}.`,
  ].filter((reason): reason is string => Boolean(reason));
}

function noRunsReason(headRefOid: string): string {
  return `NO CHECK RUNS EXIST for head ${headRefOid.slice(0, 10)} — not one, ever.\n`
    + "  Nothing has tested this code. This is the state that reads as `CLEAN`, because a required\n"
    + "  context that never ran is not a failing check; it is the absence of one.";
}

function outstandingContexts(required: string[], latest: ReturnType<typeof newestPerName>): { neverRan: string[]; unfinished: string[]; } {
  const byName = new Map(latest.map((run) => [run.name, run]));
  const missing = required.filter((context) => !byName.has(context));
  const inFlight = latest.filter((run) => run.status !== "completed").map((run) => run.name);
  const superseded = latest.filter((run) => run.status === "completed" && run.conclusion === NO_VERDICT)
    .map((run) => `${run.name} (cancelled: superseded, so it reached no verdict)`);
  const waiting = unfinishedElsewhere(inFlight, superseded)
    ? missing.map((context) => `${context} (required, and no run has reported it yet)`)
    : [];
  const neverRan = waiting.length > 0 ? [] : missing;
  return { neverRan, unfinished: [...inFlight, ...superseded, ...waiting] };
}

function failingRuns(latest: ReturnType<typeof newestPerName>): string[] {
  return latest.filter((run) => run.status === "completed"
    && run.conclusion !== NO_VERDICT && !SATISFIED.has(run.conclusion ?? ""))
    .map((run) => `${run.name} (${run.conclusion})`);
}

function neverRanReason(neverRan: string[]): string {
  return `REQUIRED CONTEXT NEVER RAN: ${neverRan.join(", ")}.\n`
    + "  Present-and-failing and never-ran are different states; this is the second.\n"
    + "  Every other run has CONCLUDED, so this is not \"not yet\": that job was removed, renamed, or\n"
    + "  never triggered. Go and find out which.";
}

/**
 * Is anything still going, so that a context with no run yet may simply not have started?
 *
 * A SUPERSEDED RUN COUNTS, and that is #1007's ruling rather than a convenience: a cancelled context
 * means a replacement run is already going, which is the same world as one in flight and the same
 * remedy. Taking only `inFlight` here would report an absence on a head whose replacement run has not
 * yet produced its check-runs -- the exact moment this is for.
 *
 * @param inFlight the contexts whose latest run is not completed
 * @param superseded the cancelled contexts, each with its note
 */
function unfinishedElsewhere(inFlight: string[], superseded: string[]): boolean {
  return inFlight.length > 0 || superseded.length > 0;
}

/**
 * THE NEWEST RUN PER NAME -- #902, and it is a correctness fix rather than tidying.
 *
 * GitHub keeps every check run for a head, so one name appears once per workflow run: a cancelled or
 * superseded attempt sits in the list beside the one that actually decided. This module read EVERY entry
 * (`unfinished` and `failing` swept the whole array, and `new Map` kept whichever came last in it), so a
 * single cancelled run made a green pull request read red. **Measured on 2026-09-11: two different
 * sessions read #996 as red within twenty minutes, from a `gate` job in a run that had been cancelled
 * 22 seconds after it started.**
 *
 * BY ID, NOT BY `completedAt`: an id is monotonic and always present, while a run still in flight has no
 * completion time at all -- ordering on that would drop exactly the in-flight run the STILL RUNNING
 * sentence exists to report. A run carrying no id sorts oldest and ties go to array order, so a caller
 * that does not supply ids keeps precisely its previous behaviour rather than silently losing runs.
 *
 * @param runs every check run on a head, one entry per workflow run
 */
export function newestPerName(runs: { id?: number; name: string; status: string; conclusion: string | null; }[]): { id?: number; name: string; status: string; conclusion: string | null; }[] {
  const byName: Map<string, { id?: number; name: string; status: string; conclusion: string | null; }> = new Map();
  for (const run of runs) {
    if (isNewerRun(run, byName.get(run.name))) byName.set(run.name, run);
  }
  return [...byName.values()];
}

/** Whether `run` replaces `seen`, the newest run of its name so far: by id, a run without one counting as 0. PURE. */
function isNewerRun(run: Readonly<{ id?: number }>, seen: Readonly<{ id?: number }> | undefined): boolean {
  return !seen || (run.id ?? 0) >= (seen.id ?? 0);
}
