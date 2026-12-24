/**
 * The runs each phase of a row has, read from its events: a run is a stretch with a start and, when it ended, an end.
 */
import type { TraceEvent } from "../store.ts";
import { waveEnd, wavesByHead } from "./ci-waves.ts";
import { byTime } from "./pulls.ts";
import { turnSpan } from "./spans.ts";
import { duration, short } from "./time-text.ts";
import { type Built, type Context, type Cut, type Pull } from "./waterfall-types.ts";

export const without = (why: string): Built => ({ runs: [], why });

function specRuns(ctx: Context): Built {
  if (!ctx.filed) return without("not held: no `filed` event of a row in the store (a trace of a pull request that closes no row has none)");
  return { runs: [cut(ctx, { phase: "spec", label: "row filed -> claimed", from: ctx.filed.at, to: ctx.claim?.at ?? null })], why: null };
}

/**
 * A run. `to` null is open: with no end record it is OPEN, unless the pull request or row closed after it began, when it is CUT there. An end before its start (clocks of two sources
 * that disagree) is clamped to the start and says so.
 * @param ctx the row's events and where its waves end
 * @param input the run's phase, label and bounds
 * @param input.phase the phase the run belongs to
 * @param input.label what the run is called in the waterfall
 * @param input.from when the run began
 * @param input.to when the run ended, or `null` while it is open
 * @param input.note what is worth saying about the run, if anything
 */
function cut(ctx: Context, { phase, label, from, to, note }: { phase: string; label: string; from: number; to: number | null; note?: string; }): Cut {
  const clamped = to !== null && to < from;
  const noted = [note, clamped ? `ended ${duration(from - (to as number))} before it began by the clocks of two sources: clamped to nothing` : undefined].filter(Boolean).join("; ");
  const rest = noted === "" ? {} : { note: noted };
  if (to !== null) return { phase, label, from, to: Math.max(from, to), state: "ended", ...rest };
  if (ctx.stop !== null && ctx.stop >= from) return { phase, label, from, to: ctx.stop, state: "cut", ...rest };
  return { phase, label, from, to: null, state: "open", ...rest };
}

function claimRuns(ctx: Context): Built {
  if (!ctx.claim) return without("not held: no claim record in the store");
  const start = claimantStart(ctx);
  const label = `claimed by ${ctx.claim.claimant} -> its first turn`;
  return { runs: [cut(ctx, { phase: "claim", label, from: ctx.claim.at, to: start?.began ?? null })], why: null };
}

/**
 * The claimant's first turn on the row at or after the claim, and when it began: not before the claim (a claim made inside the turn begins the turn's work, not the wait).
 * @param ctx the row's events and turns
 */
function claimantStart(ctx: Context) {
  const claim = ctx.claim;
  if (!claim?.claimant) return null;
  const first = ctx.turns.find((turn) => turn.session === claim.claimant && turn.at >= claim.at);
  return first ? { turn: first, began: Math.max(claim.at, turnSpan(first)[0]) } : null;
}

function buildRuns(ctx: Context): Built {
  const start = claimantStart(ctx);
  const opened = ctx.pulls.flatMap((pull) => (pull.opened ? [pull.opened] : [])).sort(byTime)[0];
  if (!start) return without(ctx.claim ? `not held: no turn of ${ctx.claim.claimant} on the row at or after its claim is in the store` : "not held: no claim record, so no claimant whose first turn could begin it");
  return { runs: [cut(ctx, { phase: "build", label: `${ctx.claim?.claimant}'s first turn -> pull request opened`, from: start.began, to: opened?.at ?? null })], why: null };
}

/**
 * Whether the pull request got as far as a queue entry or a merge, which a draft cannot.
 * @param pull the pull request
 */
const wasReady = (pull: Pull) => pull.adds.length > 0 || pull.merged !== undefined;

function verifyRuns(ctx: Context): Built {
  const runs = ctx.pulls.flatMap((pull) => verifyRun(ctx, pull, { several: ctx.pulls.length > 1 }));
  return runs.length > 0 ? { runs, why: null } : without("not reached: no pull request opened");
}

function verifyRun(ctx: Context, pull: Pull, { several }: { several: boolean; }) {
  const { opened, ready } = pull;
  if (!opened) return [];
  const label = `${several ? `#${pull.number} ` : ""}opened -> ready_for_review`;
  if (ready) return [cut(ctx, { phase: "verify", label, from: opened.at, to: ready.at })];
  return unmarkedVerify(ctx, pull, label);
}

/**
 * The verify run of a pull request that has no `ready_for_review` event, read from what `opened.draft` says (`null`, or absent from a record written before the field, is
 * "the store does not say"; only `false` is "opened ready").
 * @param ctx the row's events and where its waves end
 * @param pull the pull request
 * @param label the label the run is shown under
 */
function unmarkedVerify(ctx: Context, pull: Pull, label: string) {
  const opened = (pull.opened as TraceEvent);
  const draft = (opened as TraceEvent & { draft?: boolean | null }).draft;
  const instant = (note: string) => [cut(ctx, { phase: "verify", label, from: opened.at, to: opened.at, note })];
  if (draft === false) return instant("opened ready (draft: false), so no ready_for_review event and no draft stage");
  if (draft === true && wasReady(pull)) return instant("opened as a draft and then queued or merged, but the store holds no ready_for_review event: the end of the draft stage is not held");
  if (draft === true) return [cut(ctx, { phase: "verify", label, from: opened.at, to: null, note: "opened as a draft, no ready_for_review yet: still a draft" })];
  if (wasReady(pull)) return instant("no ready_for_review event, and it was queued or merged: the store's `opened` does not say whether it began as a draft");
  return [cut(ctx, { phase: "verify", label, from: opened.at, to: null, note: "no ready_for_review yet: still a draft, or opened ready (the store's `opened` does not say which)" })];
}

function reviewRuns(ctx: Context): Built {
  const runs = ctx.pulls.flatMap((pull) => reviewRounds(ctx, pull, { several: ctx.pulls.length > 1 }));
  return runs.length > 0 ? { runs, why: null } : without("not reached: no pull request opened");
}

/**
 * The review rounds of one pull request: a push (the opening, or a head that moved after it) starts one, and the next review of any kind ends it. A ready mark starts one only when
 * the head has not been reviewed since it last moved, so a draft approved and then marked ready is not waiting for a second review. A reviewer reads a settled DRAFT (#3406 was approved
 * as one), so a draft's pushes count.
 * @param ctx the row's events and where its waves end
 * @param pull the pull request
 * @param input the options of this read
 * @param input.several whether the row has more than one pull request, so labels name them
 */
function reviewRounds(ctx: Context, pull: Pull, { several }: { several: boolean; }): Cut[] {
  if (!pull.opened) return [];
  const tag = several ? `#${pull.number} ` : "";
  const { rounds, pending } = walkReviewItems({ ctx, items: reviewItems(pull, pull.opened), tag });
  if (pending) rounds.push(cut(ctx, { phase: "review", label: `${tag}${pending.what} -> review`, from: pending.at, to: null }));
  return rounds;
}

function reviewItems(pull: Pull, opened: TraceEvent): { kind: string; at: number; what: string; }[] {
  return [
    { kind: "push", at: opened.at, what: "opened" }, ...(pull.ready ? [{ kind: "ready-mark", at: pull.ready.at, what: "marked ready" }] : []),
    ...pull.heads.filter((head) => head.at > opened.at).map((head) => ({ kind: "push", at: head.at, what: `push ${short(head.headSha)}` })),
    ...pull.reviews.map((review) => ({ kind: "review", at: review.at, what: "" })),
  ].sort((a, b) => a.at - b.at || Number(a.kind === "review") - Number(b.kind === "review"));
}

function walkReviewItems({ ctx, items, tag }: { ctx: Context; items: { kind: string; at: number; what: string; }[]; tag: string; }): { rounds: Cut[]; pending: { at: number; what: string; } | null; } {
  const rounds: Cut[] = [];
  let pending: { at: number; what: string; } | null = null;
  let unreviewed = true;
  for (const item of items) {
    if (item.kind !== "ready-mark") unreviewed = item.kind === "push";
    if (item.kind === "review") pending = closeReview({ ctx, pending, item, tag, rounds });
    else if (unreviewed) pending ??= { at: item.at, what: item.what };
  }
  return { rounds, pending };
}

function closeReview({ ctx, pending, item, tag, rounds }: { ctx: Context; pending: { at: number; what: string; } | null; item: { kind: string; at: number; what: string; }; tag: string; rounds: Cut[]; }): { at: number; what: string; } | null {
  if (pending !== null) rounds.push(cut(ctx, { phase: "review", label: `${tag}${pending.what} -> review`, from: pending.at, to: item.at }));
  return null;
}

function ciRuns(ctx: Context): Built {
  const runs = ctx.pulls.flatMap((pull) => ciRounds(ctx, pull, { several: ctx.pulls.length > 1 }));
  return runs.length > 0 ? { runs, why: null } : without("not held: no check-run of any head of the pull requests is in the store");
}

/**
 * A head's time is its commit's date, because the store holds no push time.
 * @param ctx the row's events and where its waves end
 * @param pull the pull request
 * @param input the options of this read
 * @param input.several whether the row has more than one pull request, so labels name them
 */
function ciRounds(ctx: Context, pull: Pull, { several }: { several: boolean; }): Cut[] {
  return wavesByHead(pull).flatMap(({ sha, waves }) => waves.map((wave, index) => {
    const committed = pull.heads.find((head) => head.headSha === sha)?.at ?? Number.NEGATIVE_INFINITY;
    const firstStart = Math.min(...wave.map((run) => run.startedAt ?? run.at));
    const from = index === 0 ? Math.min(Math.max(committed, pull.opened?.at ?? firstStart), firstStart) : firstStart;
    const label = `${several ? `#${pull.number} ` : ""}head ${short(sha)}${waves.length > 1 ? `, wave ${index + 1}` : ""} -> its last of ${wave.length} check-runs`;
    return cut(ctx, { phase: "CI", label, from, to: waveEnd(wave) });
  }));
}

function queueRuns(ctx: Context): Built {
  const runs = ctx.pulls.flatMap((pull) => (pull.adds.length === 0 ? [] : [cut(ctx, { phase: "queue", label: `${ctx.pulls.length > 1 ? `#${pull.number} ` : ""}first queue entry -> merged`, from: pull.adds[0].at, to: pull.merged?.at ?? null })]));
  if (runs.length > 0) return { runs, why: null };
  return without(ctx.pulls.some((pull) => pull.merged) ? "not reached: merged with no queue entry in the store" : "not reached: no queue entry");
}

function mergeRuns(ctx: Context): Built {
  const merged = ctx.pulls.filter((pull) => pull.merged);
  const lastAt = Math.max(...merged.map((pull) => (pull.merged as TraceEvent).at));
  const runs = merged.map((pull) => {
    const at = (pull.merged as TraceEvent).at;
    return cut(ctx, { phase: "merge", label: `${ctx.pulls.length > 1 ? `#${pull.number} ` : ""}merged -> closed`, from: at, to: closeOf(ctx, pull, { last: at === lastAt })?.at ?? null });
  });
  return runs.length > 0 ? { runs, why: null } : without("not reached: no pull request merged");
}

/**
 * `last`: the last merge of the row, which is the one that closes it
 * @param ctx the row's events and turns
 * @param pull the pull request
 * @param input the closing options
 * @param input.last whether this is the last merge of the row
 */
function closeOf(ctx: Context, pull: Pull, { last }: { last: boolean; }) {
  const merged = (pull.merged as TraceEvent);
  const rowClose = last ? ctx.rowClosed.find((event) => event.at >= merged.at) : undefined;
  return rowClose ?? (pull.closed && pull.closed.at >= merged.at ? pull.closed : undefined);
}

export const BUILDERS: Record<string, (ctx: Context) => Built> = { spec: specRuns, claim: claimRuns, build: buildRuns, verify: verifyRuns, review: reviewRuns, CI: ciRuns, queue: queueRuns, merge: mergeRuns };
