/**
 * The asks of open pull requests that no live session owns: which red or long-approved pull request is asked of `orchestrator`, and the order that carries each ask.
 * The flag that turns the asks on is read where the orders are decided, so this module makes an ask only when it is called.
 */
import { subjectMention, subjectRef } from "../review/review-attribution.ts";
import { approvedSince, UNQUEUED_MINUTES } from "../pulls/approved-unqueued.ts";
import { OUTSIDE, declaredIdentities, reviewTrustOf } from "../review/review-trust.ts";
import type { DeclaredIdentities } from "../review/review-trust.types.ts";
import { CAUSE_OF_STALL, MS_PER_MINUTE, STALL_REASON, hungCheckOf, ownerOfPr, redStartedAt, stallReasonOf } from "./pr-orders/pr-gate-readings.ts";

/** The flag `prs.ownerlessAsk`, default off. With it on, a red pull request the chairman opened with no session on it keeps its red build's order, addressed to `OWNERLESS_ASK_SESSION` instead of being withheld. */
export const OWNERLESS_ASK_FLAG = "prs.ownerlessAsk";
/** The reader an ownerless red pull request is asked of: `orchestrator` can re-lane it to a session that should fix it, or close it. */
export const OWNERLESS_ASK_SESSION = "orchestrator";
/** The stall reasons that are a red build: the PR's own red check, the queue's ejection, and a build that never finished. */
const RED_STALL_REASONS: readonly string[] = Object.freeze([STALL_REASON.RED, STALL_REASON.EJECTED, STALL_REASON.HUNG_CHECK]);
/**
 * The owner sources the ask reaches: `ceo` is nobody named and `owner-gone` a dead owner, and `chairman-author` is a chairman's own pull request. A dependency
 * bot's pull request keeps its worker, and an automation writer's keeps its own rung.
 */
const OWNERLESS_ASK_SOURCES: readonly string[] = Object.freeze(["chairman-author", "ceo", "owner-gone"]);

/**
 * Why one pull request is asked of `OWNERLESS_ASK_SESSION`, and since when. `reason` is the stall it is asked for,
 * `source` the owner rung it was found under, `minutes` how long that has held (`null` when no time was read), `mention` the pull request's name.
 */
export type OwnerlessAsk = { reason: string; source: string; minutes: number | null; mention: string; number: number; repo: string; };

/**
 * The open pull requests the ask reaches (`ownerlessAskOf` is not `null`). This is the population `ownerless-pr-unreached` counts. PURE.
 * @param prs the open pull requests
 * @param options the required checks, the clock and the identities the org declares
 * @param options.required the required checks, or `null`
 * @param options.nowMs the clock, in milliseconds
 * @param options.declared the identities the org declares
 */
export function ownerlessRedPrs(prs: any[], { required = null, nowMs = Date.now(), declared = declaredIdentities() }: { required?: string[] | null; nowMs?: number; declared?: DeclaredIdentities } = {}): any[] {
  return (prs ?? []).filter((pr) => ownerlessAskOf({ pr, required, nowMs, declared }) !== null);
}

/**
 * The ask for ONE pull request, or `null`. The pull request must carry no session (owner source `chairman-author`,
 * `ceo` or `owner-gone`) and be one of: red, ejected or hung (`RED_STALL_REASONS`), or approved and out of the queue for MORE than `UNQUEUED_MINUTES`.
 * An OUTSIDE pull request is never asked under `ceo` or `owner-gone`: its author is not ours to wake, and `reviewOnlyRefs` withholds it. PURE.
 * @param options the pull request, the required checks, the clock and the identities the org declares
 * @param options.pr the open pull request
 * @param options.required the required checks, or `null`
 * @param options.nowMs the clock, in milliseconds
 * @param options.declared the identities the org declares
 */
export function ownerlessAskOf(options: { pr: any; required: string[] | null; nowMs: number; declared?: DeclaredIdentities }): OwnerlessAsk | null {
  const { pr, required, nowMs, declared = declaredIdentities() } = options;
  if (!pr) return null;
  const { source } = ownerOfPr(pr);
  if (!OWNERLESS_ASK_SOURCES.includes(source)) return null;
  if (source !== "chairman-author" && reviewTrustOf(pr, declared) === OUTSIDE) return null;
  const reason = stallReasonOf(pr, required, nowMs);
  if (RED_STALL_REASONS.includes(reason)) return redStallAsk(pr, { reason, source, required, nowMs });
  if (reason !== STALL_REASON.UNARMED) return null;
  return approvedUnqueuedAsk(pr, { reason, source, nowMs });
}

/**
 * The ask for a red, ejected or hung pull request, timed from the moment its stall began.
 * @param pr the open pull request
 * @param options the stall reason, the owner rung and the required checks
 * @param options.reason the stall reason
 * @param options.source the owner rung the pull request was found under
 * @param options.required the required checks, or `null`
 * @param options.nowMs the clock, in milliseconds
 */
function redStallAsk(pr: any, options: { reason: string; source: string; required: string[] | null; nowMs: number }): OwnerlessAsk {
  const { reason, source, required, nowMs } = options;
  const since = stalledSinceMs({ pr, reason, required, nowMs });
  return { reason, source, minutes: since === null ? null : minutesBetween(since, nowMs), mention: subjectMention(pr), number: pr.number, repo: pr.repo };
}

/**
 * The ask for an approved pull request out of the queue for longer than `UNQUEUED_MINUTES`, or `null` while it has not been that long.
 * @param pr the open pull request
 * @param options the stall reason, the owner rung and the clock
 * @param options.reason the stall reason
 * @param options.source the owner rung the pull request was found under
 * @param options.nowMs the clock, in milliseconds
 */
function approvedUnqueuedAsk(pr: any, options: { reason: string; source: string; nowMs: number }): OwnerlessAsk | null {
  const { reason, source, nowMs } = options;
  const approved = approvedSince(pr.reviews);
  if (approved === null || nowMs - approved <= UNQUEUED_MINUTES * MS_PER_MINUTE) return null;
  return { reason, source, minutes: minutesBetween(approved, nowMs), mention: subjectMention(pr), number: pr.number, repo: pr.repo };
}

/**
 * Whole minutes from `sinceMs` to `nowMs`, never negative.
 * @param sinceMs the moment the wait began, in milliseconds
 * @param nowMs the clock, in milliseconds
 */
function minutesBetween(sinceMs: number, nowMs: number): number {
  return Math.max(0, Math.floor((nowMs - sinceMs) / MS_PER_MINUTE));
}

/**
 * The moment a red, ejected or hung pull request's stall began, in ms, or `null` when no time was read.
 * @param options the pull request, its stall reason, the required checks and the clock
 * @param options.pr the pull request
 * @param options.reason the stall reason
 * @param options.required the required checks, or `null`
 * @param options.nowMs the clock, in milliseconds
 */
function stalledSinceMs(options: { pr: any; reason: string; required: string[] | null; nowMs: number }): number | null {
  const { pr, reason, required, nowMs } = options;
  const at = reason === STALL_REASON.EJECTED ? pr.ejection?.removedAt
    : reason === STALL_REASON.HUNG_CHECK ? hungCheckOf(pr, required, nowMs)?.startedAt
    : redStartedAt(pr, required);
  const ms = Date.parse(String(at ?? ""));
  return Number.isFinite(ms) ? ms : null;
}

/**
 * The asks of one tick, keyed by the subject each order carries (`pr-<ref>`), so `withholdOutsideFollowUps` can re-address the order and
 * say why. PURE.
 * @param prs the open pull requests
 * @param options the required checks, the clock and the identities the org declares
 * @param options.required the required checks, or `null`
 * @param options.nowMs the clock, in milliseconds
 * @param options.declared the identities the org declares
 */
export function ownerlessAsks(prs: any[], { required = null, nowMs = Date.now(), declared = declaredIdentities() }: { required?: string[] | null; nowMs?: number; declared?: DeclaredIdentities } = {}): Map<string, OwnerlessAsk> {
  return new Map((prs ?? []).flatMap((pr) => {
    const ask = ownerlessAskOf({ pr, required, nowMs, declared });
    return ask ? [[`pr-${subjectRef(pr.repoKey, pr.number)}`, ask] as const] : [];
  }));
}

/**
 * The order re-addressed to the reader of an ownerless pull request. Its causeKey moves with the session, as `toDependencyBotWorker`'s
 * does, from the session the order was made to (`ceo`, or `product-manager` for a dead owner). Its prompt OPENS WITH the ask: the pull request, the owner source
 * it was found under and the minutes it has held, so the reader needs no history to act on it.
 * @param order the order the gate made
 * @param ask the ask the pull request is under
 */
export function toOrchestrator(order: any, ask: OwnerlessAsk) {
  return { ...order, session: OWNERLESS_ASK_SESSION, prompt: `${askSentence(ask)} ${order.prompt}`, causeKey: order.causeKey.replace(`${order.session}/`, `${OWNERLESS_ASK_SESSION}/`) };
}

/**
 * The sentence that opens every ask: the pull request, its owner source and how long it has held.
 * @param ask the ask to describe
 */
function askSentence(ask: OwnerlessAsk): string {
  const held = ask.minutes === null ? "for a time no read gives" : `for ${ask.minutes} min`;
  const state = ask.reason === STALL_REASON.UNARMED ? "approved and out of the merge queue" : "stalled on its own checks";
  return `ASKED OF YOU, the reader, because no live session owns ${ask.mention}: its owner source is \`${ask.source}\`, and it has been ${state} ${held}.`;
}

/**
 * The order for an approved pull request out of the queue, addressed to `OWNERLESS_ASK_SESSION`, one per asked pull request. `decide` makes no
 * per-pull-request order for `pr-green-unarmed`: `greenUnarmedOrders` makes ONE order for the machine, to product-manager, naming every unarmed pull request at once.
 * So an approved pull request nobody owns would otherwise reach no reader it could act for. The aggregate is left as it was. Nothing here is withheld, because the
 * ask IS the order. PURE.
 * @param asks the asks of this tick, keyed by subject
 */
export function ownerlessUnarmedOrders(asks: Map<string, OwnerlessAsk>): { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; }[] {
  const cause = (CAUSE_OF_STALL as Record<string, string>)[STALL_REASON.UNARMED];
  return [...asks].filter(([, ask]) => ask.reason === STALL_REASON.UNARMED).map(([subject, ask]) => ({
    session: OWNERLESS_ASK_SESSION,
    cause,
    subject,
    discriminator: STALL_REASON.UNARMED,
    prompt: `${askSentence(ask)} It is green on every required check and not held, and nothing has armed it. Arm it with `
      + `\`node packages/agent-org/src/pulls/arm-pr.ts --pr=${ask.number} --repo=${ask.repo}\` if it should merge, or put a \`hold:\` label on it if it should not.`,
    causeKey: `${OWNERLESS_ASK_SESSION}/${cause}/${subject}`,
  }));
}

