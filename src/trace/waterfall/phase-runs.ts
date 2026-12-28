/**
 * The runs each phase of a row has, read from its events: a run is a stretch with a start and, when it ended, an end.
 */
import type { TraceEvent } from "../store.ts";
import { waveEnd, wavesByHead } from "./ci-waves.ts";
import type { Built, Context, Cut, Pull } from "./index.types.ts";
import type { Builder, CloseOptions, CloseReviewInput, CutInput, DraftedEvent, LabelOptions, PendingReview, ReviewItem, WalkReviewInput, WalkReviewResult } from "./phase-runs.types.ts";
import { byTime } from "./pulls.ts";
import { turnSpan } from "./spans.ts";
import { duration, short } from "./time-text.ts";

export const without = (why: string): Built => ({ runs: [], why });

function specRuns(context: Context): Built {
  if (!context.filed) return without("not held: no `filed` event of a row in the store (a trace of a pull request that closes no row has none)");
  return { runs: [cut(context, { phase: "spec", label: "row filed -> claimed", from: context.filed.at, to: context.claim?.at ?? null })], why: null };
}

/**
 * A run. `to` null is open: with no end record it is OPEN, unless the pull request or row closed after it began, when it is CUT there. An end before its start (clocks of two sources
 * that disagree) is clamped to the start and says so.
 * @param context the row's events and where its waves end
 * @param input the run's phase, label and bounds
 * @param input.phase the phase the run belongs to
 * @param input.label what the run is called in the waterfall
 * @param input.from when the run began
 * @param input.to when the run ended, or `null` while it is open
 * @param input.note what is worth saying about the run, if anything
 */
function cut(context: Context, { phase, label, from, to, note }: CutInput): Cut {
  const isClamped = to !== null && to < from;
  const noted = [note, isClamped ? `ended ${duration(from - (to as number))} before it began by the clocks of two sources: clamped to nothing` : undefined].filter(Boolean).join("; ");
  const rest = noted === "" ? {} : { note: noted };
  if (to !== null) return { phase, label, from, to: Math.max(from, to), state: "ended", ...rest };
  if (context.stop !== null && context.stop >= from) return { phase, label, from, to: context.stop, state: "cut", ...rest };
  return { phase, label, from, to: null, state: "open", ...rest };
}

function claimRuns(context: Context): Built {
  if (!context.claim) return without("not held: no claim record in the store");
  const start = claimantStart(context);
  const label = `claimed by ${context.claim.claimant} -> its first turn`;
  return { runs: [cut(context, { phase: "claim", label, from: context.claim.at, to: start?.began ?? null })], why: null };
}

/**
 * The claimant's first turn on the row at or after the claim, and when it began: not before the claim (a claim made inside the turn begins the turn's work, not the wait).
 * @param context the row's events and turns
 */
function claimantStart(context: Context) {
  const claim = context.claim;
  if (!claim?.claimant) return null;
  const first = context.turns.find((turn) => turn.session === claim.claimant && turn.at >= claim.at);
  return first ? { turn: first, began: Math.max(claim.at, turnSpan(first)[0]) } : null;
}

function buildRuns(context: Context): Built {
  const start = claimantStart(context);
  const opened = context.pulls.flatMap((pull) => (pull.opened ? [pull.opened] : [])).toSorted(byTime)[0];
  if (!start) return without(context.claim ? `not held: no turn of ${context.claim.claimant} on the row at or after its claim is in the store` : "not held: no claim record, so no claimant whose first turn could begin it");
  return { runs: [cut(context, { phase: "build", label: `${context.claim?.claimant}'s first turn -> pull request opened`, from: start.began, to: opened?.at ?? null })], why: null };
}

/**
 * Whether the pull request got as far as a queue entry or a merge, which a draft cannot.
 * @param pull the pull request
 */
const wasReady = (pull: Pull) => pull.adds.length > 0 || pull.merged !== undefined;

function verifyRuns(context: Context): Built {
  const runs = context.pulls.flatMap((pull) => verifyRun(context, pull, { several: context.pulls.length > 1 }));
  return runs.length > 0 ? { runs, why: null } : without("not reached: no pull request opened");
}

function verifyRun(context: Context, pull: Pull, { several }: LabelOptions) {
  const { opened, ready } = pull;
  if (!opened) return [];
  const label = `${several ? `#${pull.number} ` : ""}opened -> ready_for_review`;
  if (ready) return [cut(context, { phase: "verify", label, from: opened.at, to: ready.at })];
  return unmarkedVerify(context, pull, label);
}

/**
 * The verify run of a pull request that has no `ready_for_review` event, read from what `opened.draft` says (left out when the read could not say, or on a record written before the field, is
 * "the store does not say"; only `false` is "opened ready").
 * @param context the row's events and where its waves end
 * @param pull the pull request
 * @param label the label the run is shown under
 */
function unmarkedVerify(context: Context, pull: Pull, label: string) {
  const opened = (pull.opened as TraceEvent);
  const draft = (opened as DraftedEvent).draft;
  const instant = (note: string) => [cut(context, { phase: "verify", label, from: opened.at, to: opened.at, note })];
  if (draft === false) return instant("opened ready (draft: false), so no ready_for_review event and no draft stage");
  if (draft === true && wasReady(pull)) return instant("opened as a draft and then queued or merged, but the store holds no ready_for_review event: the end of the draft stage is not held");
  if (draft === true) return [cut(context, { phase: "verify", label, from: opened.at, to: null, note: "opened as a draft, no ready_for_review yet: still a draft" })];
  if (wasReady(pull)) return instant("no ready_for_review event, and it was queued or merged: the store's `opened` does not say whether it began as a draft");
  return [cut(context, { phase: "verify", label, from: opened.at, to: null, note: "no ready_for_review yet: still a draft, or opened ready (the store's `opened` does not say which)" })];
}

function reviewRuns(context: Context): Built {
  const runs = context.pulls.flatMap((pull) => reviewRounds(context, pull, { several: context.pulls.length > 1 }));
  return runs.length > 0 ? { runs, why: null } : without("not reached: no pull request opened");
}

/**
 * The review rounds of one pull request: a push (the opening, or a head that moved after it) starts one, and the next review of any kind ends it. A ready mark starts one only when
 * the head has not been reviewed since it last moved, so a draft approved and then marked ready is not waiting for a second review. A reviewer reads a settled DRAFT (#3406 was approved
 * as one), so a draft's pushes count.
 * @param context the row's events and where its waves end
 * @param pull the pull request
 * @param input the options of this read
 * @param input.several whether the row has more than one pull request, so labels name them
 */
function reviewRounds(context: Context, pull: Pull, { several }: LabelOptions): Cut[] {
  if (!pull.opened) return [];
  const tag = several ? `#${pull.number} ` : "";
  const { rounds, pending } = walkReviewItems({ context, items: reviewItems(pull, pull.opened), tag });
  if (pending) rounds.push(cut(context, { phase: "review", label: `${tag}${pending.what} -> review`, from: pending.at, to: null }));
  return rounds;
}

function reviewItems(pull: Pull, opened: TraceEvent): ReviewItem[] {
  return [
    { kind: "push", at: opened.at, what: "opened" }, ...(pull.ready ? [{ kind: "ready-mark", at: pull.ready.at, what: "marked ready" }] : []),
    ...pull.heads.filter((head) => head.at > opened.at).map((head) => ({ kind: "push", at: head.at, what: `push ${short(head.headSha ?? undefined)}` })),
    ...pull.reviews.map((review) => ({ kind: "review", at: review.at, what: "" })),
  ].toSorted((a, b) => a.at - b.at || Number(a.kind === "review") - Number(b.kind === "review"));
}

function walkReviewItems({ context, items, tag }: WalkReviewInput): WalkReviewResult {
  const rounds: Cut[] = [];
  let pending: PendingReview | null = null;
  let isUnreviewed = true;
  for (const item of items) {
    if (item.kind !== "ready-mark") isUnreviewed = item.kind === "push";
    if (item.kind === "review") pending = closeReview({ context, pending, item, tag, rounds });
    else if (isUnreviewed) pending ??= { at: item.at, what: item.what };
  }
  return { rounds, pending };
}

function closeReview({ context, pending, item, tag, rounds }: CloseReviewInput): PendingReview | null {
  if (pending !== null) rounds.push(cut(context, { phase: "review", label: `${tag}${pending.what} -> review`, from: pending.at, to: item.at }));
  return null;
}

function ciRuns(context: Context): Built {
  const runs = context.pulls.flatMap((pull) => ciRounds(context, pull, { several: context.pulls.length > 1 }));
  return runs.length > 0 ? { runs, why: null } : without("not held: no check-run of any head of the pull requests is in the store");
}

/**
 * A head's time is its commit's date, because the store holds no push time.
 * @param context the row's events and where its waves end
 * @param pull the pull request
 * @param input the options of this read
 * @param input.several whether the row has more than one pull request, so labels name them
 */
function ciRounds(context: Context, pull: Pull, { several }: LabelOptions): Cut[] {
  return wavesByHead(pull).flatMap(({ sha, waves }) => waves.map((wave, index) => {
    const committed = pull.heads.find((head) => head.headSha === sha)?.at ?? -Infinity;
    const firstStart = Math.min(...wave.map((run) => run.startedAt ?? run.at));
    const from = index === 0 ? Math.min(Math.max(committed, pull.opened?.at ?? firstStart), firstStart) : firstStart;
    const label = `${several ? `#${pull.number} ` : ""}head ${short(sha)}${waves.length > 1 ? `, wave ${index + 1}` : ""} -> its last of ${wave.length} check-runs`;
    return cut(context, { phase: "CI", label, from, to: waveEnd(wave) });
  }));
}

function queueRuns(context: Context): Built {
  const runs = context.pulls.flatMap((pull) => (pull.adds.length === 0 ? [] : [cut(context, { phase: "queue", label: `${context.pulls.length > 1 ? `#${pull.number} ` : ""}first queue entry -> merged`, from: pull.adds[0].at, to: pull.merged?.at ?? null })]));
  if (runs.length > 0) return { runs, why: null };
  return without(context.pulls.some((pull) => pull.merged) ? "not reached: merged with no queue entry in the store" : "not reached: no queue entry");
}

function mergeRuns(context: Context): Built {
  const merged = context.pulls.filter((pull) => pull.merged);
  const lastAt = Math.max(...merged.map((pull) => (pull.merged as TraceEvent).at));
  const runs = merged.map((pull) => {
    const at = (pull.merged as TraceEvent).at;
    return cut(context, { phase: "merge", label: `${context.pulls.length > 1 ? `#${pull.number} ` : ""}merged -> closed`, from: at, to: closeOf(context, pull, { last: at === lastAt })?.at ?? null });
  });
  return runs.length > 0 ? { runs, why: null } : without("not reached: no pull request merged");
}

/**
 * `last`: the last merge of the row, which is the one that closes it
 * @param context the row's events and turns
 * @param pull the pull request
 * @param input the closing options
 * @param input.last whether this is the last merge of the row
 */
function closeOf(context: Context, pull: Pull, { last }: CloseOptions) {
  const merged = (pull.merged as TraceEvent);
  const rowClose = last ? context.rowClosed.find((event) => event.at >= merged.at) : undefined;
  return rowClose ?? (pull.closed && pull.closed.at >= merged.at ? pull.closed : undefined);
}

export const BUILDERS: Record<string, Builder> = { spec: specRuns, claim: claimRuns, build: buildRuns, verify: verifyRuns, review: reviewRuns, CI: ciRuns, queue: queueRuns, merge: mergeRuns };
