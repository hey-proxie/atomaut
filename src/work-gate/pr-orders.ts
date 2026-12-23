/**
 * This file and the gate's entry point, `work-gate.ts`, form an import cycle, so nothing here may read an imported binding at load time: a top-level `const` computed from one would read it before it exists.
 * `AWAITING_EVIDENCE_QUIET_MS` stayed in `work-gate.ts` for that reason, since it multiplies `HOUR_MS`. `work-gate.ts` re-exports every name this file exports, so a caller of the gate is unchanged, and imports stay relative and leaf-shaped.
 */
import { newestPerName } from "../newest-check-run.ts";
import { reviewerSeat, subjectMention, subjectRef } from "../review/review-attribution.ts";
import { armabilityOf } from "../pr-hold-state.ts";
import { sharedFileOrders } from "./shared-file-orders.ts";
import { REPO } from "../project-identity.ts";
import { approvedSince, UNQUEUED_MINUTES } from "../approved-unqueued.ts";
import { equivalentHeads } from "../review/review-verdict.ts";
import { INSIDE, OUTSIDE, declaredIdentities, outsidePrompt, reviewTrustOf, type DeclaredIdentities, type ReviewTrust } from "../review/review-trust.ts";
import { SESSION_PREFIX, BLOCKED_LABEL, BACKLOG_LABEL, OUT_OF_RELEASE_LABEL } from "../project-vocabulary.ts";
import { PROJECT_NUMBER, PROJECT_OWNER } from "../board-snapshot-scope.ts";
import { createRow } from "../ticket-port/approved-unqueued-reads.ts";
import { readRowsByLabel } from "../ticket-port/rows-by-label.ts";
import { ensureTriageLabel } from "../ticket-port/outside-idle-writes.ts";
import { boardFiledRow } from "../ticket-port/board-filed-row.ts";
import { labelsOf, HOUR_MS } from "./vocabulary.ts";
import { conflictStateOf, CONFLICT_STATE, reviewStateOf, REVIEW_STATE } from "./pr-state.ts";
import { reviewableHead, reviewWait, awaitingEvidence, AWAITING_EVIDENCE_LABEL, AWAITING_EVIDENCE_QUIET_HOURS, AWAITING_EVIDENCE_QUIET_MS } from "./causes/pr-reviews.ts";
import { verdictAmong } from "../review/review-verdict.ts";
import { CAUSE_OF_STALL, DEAD_OWNER_FALLBACK, DEPENDENCY_BOT_WORKER_CAUSES, DEPENDENCY_BOT_WORKER_SESSION, MS_PER_MINUTE, REVIEW_CAUSES, STALL_REASON, UNOWNED_PR_SESSION, approvedAtHead, failingChecksOrder, failingRunStartedAt, hungCheckOf, isChairmanAuthoredPr, ownerOfPr, ownershipOf, reviewGateOf, settledVerdictOrder, stallReasonOf } from "./pr-orders/pr-gate-readings.ts";
import { withoutKeys } from "../lib/without-keys.ts";
import { attempt } from "../lib/attempt.ts";
import { blockingChecks, reviewerRoleFile, reviewHeadsOf, awaitingVerdictPrompt } from "../ticket-mode/reviewer-gate/verdict-orders.ts";
export { reviewerRoleFile, settledGreenOf, unrequiredRedOf, reviewHeadsOf } from "../ticket-mode/reviewer-gate/verdict-orders.ts";

/**
 * With the flag on, an OUTSIDE pull request (`reviewTrustOf`) and one the chairman authored keep only the orders that ask a reviewer for a verdict. Its red checks, conflict, not-convinced verdict and changes-requested wake no session: the author of an outside pull request is not ours to wake, and a chairman's pull request is the chairman's to finish. Every pull request order carries the subject `pr-<ref>`, which is what this matches on. PURE.
 *
 * A dependency bot's pull request is OUTSIDE too, and `ownerOfPr` names no session for it, so its red checks, conflict and not-convinced verdict are the one follow-up kept, and they go to `DEPENDENCY_BOT_WORKER_SESSION`, not `ceo`. The reroute happens here, not after the filter, because the filter is what withholds these orders: a reroute after it would never see them.
 * @param orders every order `decide` has made, in the order it made them
 * @param prs the open pull requests, which say who each one's author is
 * @param declared the identities the org declares, the same reading `perPullRequestOrders` takes
 * @param asks the ownerless asks of this tick (`ownerlessAsks`), keyed by subject. An order for an asked pull request is re-addressed to the reader, as
 *   long as it is the cause that ask is for: a red build's `pr-checks-failing`, or an approved pull request's `pr-green-unarmed`
 * @param wakes the subjects whose not-convinced verdict still wakes its reader: a same-repository session pull request whose only finding is the missing CI Acceptance run; empty with the flag OFF
 */
export function withholdOutsideFollowUps(orders: any[], prs: any[], declared: DeclaredIdentities, asks: Map<string, OwnerlessAsk> = new Map(), wakes: ReadonlySet<string> = new Set()): any[] {
  const withheld = new Set([...reviewOnlyRefs(prs, declared)].map((ref) => `pr-${ref}`));
  const botRefs = new Set(prs.filter((pr) => ownerOfPr(pr).source === "dependency-bot").map((pr) => `pr-${subjectRef(pr.repoKey, pr.number)}`));
  return orders.flatMap((order) => {
    if (botRefs.has(order.subject) && order.session === UNOWNED_PR_SESSION && DEPENDENCY_BOT_WORKER_CAUSES.includes(order.cause)) return [toDependencyBotWorker(order)];
    const ask = asks.get(order.subject);
    if (ask && order.cause === (CAUSE_OF_STALL as Record<string, string>)[ask.reason]) return [toOrchestrator(order, ask)];
    const isOrderable = !withheld.has(order.subject) || REVIEW_CAUSES.includes(order.cause) || (order.cause === "verdict-not-convinced" && wakes.has(order.subject));
    return isOrderable ? [order] : [];
  });
}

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
 * @param required the required checks, or `null`
 * @param nowMs the clock, in milliseconds
 * @param declared the identities the org declares
 */
export function ownerlessRedPrs(prs: any[], required: string[] | null = null, nowMs: number = Date.now(), declared: DeclaredIdentities = declaredIdentities()): any[] {
  return (prs ?? []).filter((pr) => ownerlessAskOf(pr, required, nowMs, declared) !== null);
}

/**
 * The ask for ONE pull request, or `null`. The pull request must carry no session (owner source `chairman-author`,
 * `ceo` or `owner-gone`) and be one of: red, ejected or hung (`RED_STALL_REASONS`), or approved and out of the queue for MORE than `UNQUEUED_MINUTES`.
 * An OUTSIDE pull request is never asked under `ceo` or `owner-gone`: its author is not ours to wake, and `reviewOnlyRefs` withholds it. PURE.
 * @param pr the open pull request
 * @param required the required checks, or `null`
 * @param nowMs the clock, in milliseconds
 * @param declared the identities the org declares
 */
export function ownerlessAskOf(pr: any, required: string[] | null, nowMs: number, declared: DeclaredIdentities = declaredIdentities()): OwnerlessAsk | null {
  if (!pr) return null;
  const { source } = ownerOfPr(pr);
  if (!OWNERLESS_ASK_SOURCES.includes(source)) return null;
  if (source !== "chairman-author" && reviewTrustOf(pr, declared) === OUTSIDE) return null;
  const reason = stallReasonOf(pr, required, nowMs);
  const mention = subjectMention(pr);
  if (RED_STALL_REASONS.includes(reason)) {
    const since = stalledSinceMs(pr, reason, required, nowMs);
    return { reason, source, minutes: since === null ? null : minutesBetween(since, nowMs), mention, number: pr.number, repo: pr.repo };
  }
  if (reason !== STALL_REASON.UNARMED) return null;
  const approved = approvedSince(pr.reviews);
  if (approved === null || nowMs - approved <= UNQUEUED_MINUTES * MS_PER_MINUTE) return null;
  return { reason, source, minutes: minutesBetween(approved, nowMs), mention, number: pr.number, repo: pr.repo };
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
 * @param pr the pull request
 * @param reason the stall reason
 * @param required the required checks, or `null`
 * @param nowMs the clock, in milliseconds
 */
function stalledSinceMs(pr: any, reason: string, required: string[] | null, nowMs: number): number | null {
  const at = reason === STALL_REASON.EJECTED ? pr.ejection?.removedAt
    : reason === STALL_REASON.HUNG_CHECK ? hungCheckOf(pr, required, nowMs)?.startedAt
    : failingRunStartedAt(blockingChecks(newestPerName(pr?.statusCheckRollup ?? []), required));
  const ms = Date.parse(String(at ?? ""));
  return Number.isFinite(ms) ? ms : null;
}

/**
 * The asks of one tick, keyed by the subject each order carries (`pr-<ref>`), so `withholdOutsideFollowUps` can re-address the order and
 * say why. PURE.
 * @param prs the open pull requests
 * @param required the required checks, or `null`
 * @param nowMs the clock, in milliseconds
 * @param declared the identities the org declares
 */
export function ownerlessAsks(prs: any[], required: string[] | null = null, nowMs: number = Date.now(), declared: DeclaredIdentities = declaredIdentities()): Map<string, OwnerlessAsk> {
  return new Map((prs ?? []).flatMap((pr) => {
    const ask = ownerlessAskOf(pr, required, nowMs, declared);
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
function toOrchestrator(order: any, ask: OwnerlessAsk) {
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
      + `\`node packages/agent-org/src/arm-pr.ts --pr=${ask.number} --repo=${ask.repo}\` if it should merge, or put a \`hold:\` label on it if it should not.`,
    causeKey: `${OWNERLESS_ASK_SESSION}/${cause}/${subject}`,
  }));
}

/**
 * The order addressed to the worker pool. Its `causeKey` moves with the session, since the key is what the wake ledger
 * dedupes on. The `fallback` a `ceo` failing order carries is `product-manager`'s, for a `ceo` that is absent: a worker is not `ceo`, so the
 * fallback is dropped with the rest of the `ceo` addressing.
 * @param order the order the gate made
 */
function toDependencyBotWorker(order: any) {
  return { ...withoutKeys(order, "fallback", "fallbackOnlyIfAbsent", "fallbackPrompt"), session: DEPENDENCY_BOT_WORKER_SESSION, causeKey: order.causeKey.replace(`${UNOWNED_PR_SESSION}/`, `${DEPENDENCY_BOT_WORKER_SESSION}/`) };
}

/**
 * With the flag on, a refusal (`pr-review-blocked`) on a pull request whose owner is gone (`ownerOfPr` reads `owner-gone`) is ordered to
 * `DEPENDENCY_BOT_WORKER_SESSION` (the engineers pool, the same pool as the dependency bot's), not to the dead session and not to `product-manager`
 * (`DEAD_OWNER_FALLBACK`), where a fresh worker takes the branch and the row over. The refusal's prompt is kept, with the label's ownership sentence taken out
 * (`toFreshWorker`) and the refusing review's words added: the fresh worker must act on those. The reroute is after `withholdOutsideFollowUps`, which never withholds a worker's pull request.
 * PURE. The flag off, nothing is rerouted and every order stays as it was.
 * @param orders every order `decide` has made, in the order it made them
 * @param prs the open pull requests, which say who owns each one
 */
export function routeDeadOwnerRefusals(orders: any[], prs: any[]): any[] {
  const gone = new Map(prs.filter((pr) => ownerOfPr(pr).source === "owner-gone").map((pr) => [`pr-${subjectRef(pr.repoKey, pr.number)}`, pr]));
  return orders.map((order) => (gone.has(order.subject) && order.cause === "pr-review-blocked" ? toFreshWorker(order, gone.get(order.subject)) : order));
}

/**
 * The refusal addressed to a fresh worker. Its `causeKey` moves with the session. Its prompt says why the worker is new, names the
 * branch it takes up, drops the sentence that says the rework is the LABEL's (the label names the ended session), and carries the refusing review's words.
 * @param order the refusal order the gate made
 * @param pr the pull request it refuses
 */
function toFreshWorker(order: any, pr: any) {
  const { session, causeKey, prompt, ...rest } = order;
  const review = [...(pr.reviews ?? [])].reverse().find((r: any) => r?.state === "CHANGES_REQUESTED");
  const findings = typeof review?.body === "string" && review.body.trim() !== ""
    ? `The refusing review's words:\n${review.body.trim()}`
    : "The refusing review carries no body in this read: read it on the pull request before the rework.";
  return {
    ...rest, session: DEPENDENCY_BOT_WORKER_SESSION, causeKey: causeKey.replace(`${session}/`, `${DEPENDENCY_BOT_WORKER_SESSION}/`),
    prompt: `Its session \`${session}\` has ENDED and nobody holds the row this pull request closes, so this rework is a FRESH worker's: take up `
      + `this pull request's branch \`${pr.headRefName}\` and its row, and act on the refusal below as the reviewer wrote it.\n`
      + `${prompt.replace(/It carries your session label, so [^.]*\.\s*/, "")}\n${findings}`,
  };
}

/**
 * The pull requests the flag orders for their review only, as `subjectRef`s: an OUTSIDE one (`reviewTrustOf`) and one the chairman
 * authored. `withholdOutsideFollowUps` matches them on an order's subject; `decide` also drops them from `reviewBlocked`'s population BEFORE the
 * `pr-review-blocked` set order is built, because that one order names several pull requests under the subject `pr-review-blocked` and no subject
 * filter can take one pull request out of it. PURE.
 * @param prs the open pull requests
 * @param declared the identities the org declares
 */
export function reviewOnlyRefs(prs: any[], declared: DeclaredIdentities): Set<string> {
  return new Set(prs.filter((pr) => reviewTrustOf(pr, declared) === OUTSIDE || isChairmanAuthoredPr(pr)).map((pr) => subjectRef(pr.repoKey, pr.number)));
}

/**
 * An outside pull request idle this long files one triage row and wakes no session. Ordering such a pull request for its review only means nothing else would
 * ever move it, and the row is the orchestrator's to triage. Literal milliseconds: this file is leaf-shaped, see the top of this file.
 */
export const OUTSIDE_IDLE_MS = 7 * 24 * 60 * 60 * 1000;
/** The label a triage row carries. A row is found again by the marker in its body, which is what makes the second tick file nothing. */
export const OUTSIDE_IDLE_LABEL = "outside-pr-idle";

type GhRun = (args: string[]) => string;

/**
 * Files one triage row for each outside pull request idle at `nowMs` whose episode has no row yet, and returns how many it filed. OFF files nothing and
 * reads nothing. A read that refuses files nothing and is logged, so the next tick retries; a board that refuses is logged, and the row stays filed.
 * @param prs the open pull requests
 * @param options the identities, the clock, the runner, the log, the switch and the reader of filed rows
 * @param options.declared the identities the org declares
 * @param options.nowMs the clock, in milliseconds
 * @param options.run runs `gh` with the given arguments and returns its output
 * @param options.log where a line about a failed read or write goes
 * @param options.enabled whether the triage is on at all
 * @param options.readFiled reads the bodies of the triage rows already filed; the open and closed ones by default
 */
export function fileOutsideIdleTriage(prs: any[], { declared, nowMs, run, log, enabled, readFiled = readOutsideIdleBodies }: {
  declared: DeclaredIdentities; nowMs: number; run: GhRun; log: (line: string) => void; enabled: boolean; readFiled?: (run: GhRun) => string[];
}): number {
  if (!enabled) return 0;
  const idle = outsideIdlePrs(prs, declared, nowMs);
  if (idle.length === 0) return 0;
  let filed: string[];
  try {
    filed = readFiled(run);
  } catch (error) {
    log(`outside-pr-idle: could not read the triage rows (${String((error as Error).message).split("\n")[0]}); the next tick retries\n`);
    return 0;
  }
  let count = 0;
  for (const pr of idle) {
    const row = outsideIdleTriage(pr);
    if (filed.some((body) => body.includes(row.marker))) continue;
    let number: number;
    try {
      ensureTriageLabel({ repo: REPO, label: OUTSIDE_IDLE_LABEL, description: "An outside pull request idle for 7 days", run });
      number = createRow({ repo: REPO, title: row.title, labels: [OUTSIDE_IDLE_LABEL], body: row.body, run });
    } catch (error) {
      log(`outside-pr-idle: could not file the row for ${row.marker} (${String((error as Error).message).split("\n")[0]}); the next tick retries\n`);
      continue;
    }
    count++;
    const boarded = attempt(() => boardFiledRow({ repo: REPO, number, owner: PROJECT_OWNER, projectNumber: PROJECT_NUMBER, status: "Backlog", labels: [BACKLOG_LABEL, OUT_OF_RELEASE_LABEL], run }));
    if (!boarded.ok) log(`outside-pr-idle: filed #${number} but could not board it (${String((boarded.error as Error).message).split("\n")[0]})\n`);
  }
  return count;
}

/**
 * The bodies of the triage rows, open and closed: a closed row still says its episode was filed, so it is not filed again. Throws when `gh` refuses.
 * @param run runs `gh` with the given arguments and returns its output
 */
export function readOutsideIdleBodies(run: GhRun): string[] {
  return (["OPEN", "CLOSED"] as const).flatMap((state) =>
    readRowsByLabel({ label: OUTSIDE_IDLE_LABEL, state, select: "number body", run }).map((row) => String(row.body ?? "")));
}

/**
 * The row for one idle pull request. The marker keys the EPISODE, the `updatedAt` that made it idle: a second tick reads the same idleness and finds
 * the row, while a touch followed by another idle week is a new episode and a new row.
 * @param pr the idle outside pull request
 */
export function outsideIdleTriage(pr: any): { marker: string; title: string; body: string } {
  const ref = subjectRef(pr.repoKey, pr.number);
  const marker = `<!-- ${OUTSIDE_IDLE_LABEL}:${ref}@${pr.updatedAt} -->`;
  const body = [
    marker,
    `Outside pull request ${ref} (https://github.com/${pr.repo}/pull/${pr.number}) has not been updated since ${pr.updatedAt}.`,
    "",
    "An outside pull request is ordered for its review only (`prs.ownerRouting`), so no session will move it. This row is for the orchestrator to triage: close it, hand it back, or find it a reviewer.",
    "",
    "Filing this row woke no session.",
  ].join("\n");
  return { marker, title: `Outside PR ${ref} idle for 7 days: triage`, body };
}

/**
 * The outside pull requests last updated `OUTSIDE_IDLE_MS` or more before `nowMs`. An `updatedAt` that does not parse is NOT idle: nothing is accused on a read that did not say.
 * @param prs the open pull requests
 * @param declared the identities the org declares
 * @param nowMs the clock, in milliseconds
 */
export function outsideIdlePrs(prs: any[], declared: DeclaredIdentities, nowMs: number): any[] {
  return prs.filter((pr) => {
    if (reviewTrustOf(pr, declared) !== OUTSIDE) return false;
    const touched = Date.parse(String(pr?.updatedAt ?? ""));
    return Number.isFinite(touched) && nowMs - touched >= OUTSIDE_IDLE_MS;
  });
}

/**
 * Every order the open pull requests earn: each one's own (`draftOrder`), the checkless ones, the ones GitHub holds for review that
 * no order reached, the later one of each pair that changes one file, then the set-wide one for labelled pull requests nobody has explained.
 * The declared identities are read once per call, and only when a pull request is asked at all.
 * @param prs the open pull requests
 * @param required the required checks, or `null`
 * @param baseTip the base branch's tip (sha and date), when given
 * @param now the clock, omitted is `Date.now()`; or `{ nowMs, recheck, rowReviewSkill, sameHeadRefail }`, which is how the flags' readings reach the orders without a 5th
 *   positional parameter (`max-params`). `recheck` omitted is OFF, so a caller that passes a bare clock, as every caller did before, gets the ordering it always got.
 */
export function perPullRequestOrders(prs: any[], required: string[] | null, baseTip?: any, now: number | { nowMs?: number; recheck?: boolean; rowReviewSkill?: boolean; sameHeadRefail?: boolean; identities?: DeclaredIdentities; } = Date.now()) {
  const { nowMs = Date.now(), recheck = false, rowReviewSkill = false, sameHeadRefail = false, identities } = typeof now === "number" ? { nowMs: now } : now;
  let declared = identities;
  const asked = prs.map((pr) => {
    declared ??= declaredIdentities();
    return { pr, order: draftOrder(pr, required, baseTip, { rowReviewSkill, sameHeadRefail }, reviewTrustOf(pr, declared)) };
  });
  const unreached = asked.filter(({ pr, order }) => order === null && !isCheckless(pr, nowMs)).map(({ pr }) => pr);
  return [...asked.flatMap(({ order }) => order ?? []), ...checklessPrOrders(prs, nowMs), ...unorderedPrOrders(unreached, required, nowMs),
    ...sharedFileOrders(prs, undefined, { recheck }), ...awaitingEvidenceStaleOrders(prs)];
}

/**
 * The one order this pull request deserves right now, or `null`.
 *
 * This asks what does THIS pull request need, and `decide` asks what does the whole queue need. At most one order, because a pull request in two states at once
 * would be a contradiction rather than two jobs.
 *
 * The review question is asked of every green pull request, draft or not: the draft-only test lives on `draft-convinced-not-ready` in `settledVerdictOrder`.
 * A red pull request is work whether or not it is a draft, and it can never reach the reviewer lane below, which requires green.
 *
 * Keyed on the patch, not the head: `causeKey` moves with the head, and an update-branch, a rebase or an amend is a new head with no new work. The heads are the
 * same work when their patch-equivalent diffs say so (`withPatchIds` reads them, `equivalentHeads` compares them), not when a headline says "Merge branch 'main'",
 * which could not see a conflict resolved by hand.
 *
 * A running head that adds no work stays in the question, because dropping the order for the minutes CI takes would re-arm it after every merge. Only
 * `draft-awaiting-verdict` is emitted from that state: a settled verdict's follow-ups wait for settled checks.
 *
 * A verdict the opener did not attribute counts as settled, by default rather than by reading the comment: waking anyway would re-prompt a reviewer who has
 * already answered, and the cost of being wrong the other way is one author-written verdict going unchallenged, which `ceo`'s spot-check of one verdict in five is the control for.
 *
 * The reviewer seat is `reviewer-<n>`, and its arithmetic lives in `review-attribution.ts`, beside the reader that checks whether a posted review obeyed it: a detector
 * with its own copy would agree with a router that had drifted. The trust is on the order, so the spawn that starts its reviewer reads it from the order and never decides it again.
 * @param pr the pull request
 * @param required the required checks, or `null`
 * @param baseTip the base branch's tip, sha and date, or `null`
 * @param flags the flags this tick reads
 * @param flags.rowReviewSkill the reading of the row-review skill flag, passed to the verdict prompt
 * @param flags.sameHeadRefail the reading of the same-head refail flag, passed to `failingChecksOrder`
 * @param trust whether the pull request is inside the org or outside it
 */
function draftOrder(pr: any, required: string[] | null = null, baseTip: { sha: string; date: string; } | null = null,
  flags: { rowReviewSkill?: boolean; sameHeadRefail?: boolean } = {}, trust: ReviewTrust = INSIDE) {
  const red = failingChecksOrder(pr, required, baseTip, { sameHeadRefail: flags.sameHeadRefail });
  if (red) return red;
  const waits = waitAndHeadOf(pr, required);
  if (waits === null) return null;
  const { wait, head } = waits;
  const heads = reviewHeadsOf(pr, head, wait);
  const found = verdictAmong(pr, heads.all);
  if (found.verdict !== null) return wait === "settled" ? settledVerdictOrder(pr, found, heads, required, trust) : null;
  if (evidenceOrConflictWithheld(pr)) return null;
  const approvalOrder = approvalNotCountedOrderWhenHeld(pr, wait, heads);
  if (approvalOrder !== null) return approvalOrder;

  const session = reviewerSeat(pr);
  return {
    session,
    cause: "draft-awaiting-verdict",
    subject: `pr-${subjectRef(pr.repoKey, pr.number)}`,
    discriminator: heads.key,
    prompt: trust === OUTSIDE ? outsidePrompt(pr, heads.head8, reviewerRoleFile(pr)) : awaitingVerdictPrompt(pr, heads, { rowReviewSkill: flags.rowReviewSkill }),
    causeKey: `${session}/draft-awaiting-verdict/pr-${subjectRef(pr.repoKey, pr.number)}/${heads.key}`,
    trust,
  };
}

/**
 * The wait state and the head a pull request's review is asked of, or `null` when no review is asked of it: a check that a PERSON clears is the chairman's (a11ign#5528), and a head that is not knowable yet, or a wait that could not be read, asks nothing until the checks settle.
 * @param pr the pull request
 * @param required the required checks, or `null`
 */
function waitAndHeadOf(pr: any, required: string[] | null): { wait: "settled" | "running"; head: string; } | null {
  if (reviewGateOf(pr, required) === "human") return null;
  const wait = reviewWait(pr, required);
  const head = wait === "settled" ? reviewableHead(pr, required) : unchangedRunningHead(pr, wait);
  if (!head || !wait) return null;
  return { wait, head };
}

/**
 * A pull request waiting for an external run is not asked for a verdict, and one that conflicts with its base is not asked for a first look: its next move is the rebase, which `pr-merge-conflict` orders the owner to make and which changes the head, so a verdict now is paid for and then outlived. Both sit AFTER the settled-verdict read on purpose: a verdict already given is still acted on, and only the REQUEST is withheld. `UNREAD` is not `CONFLICTING`: an unknown state is never an accusation.
 * @param pr the pull request
 */
function evidenceOrConflictWithheld(pr: any): boolean {
  return awaitingEvidence(pr) || conflictStateOf(pr) === CONFLICT_STATE.CONFLICTING;
}

/**
 * A green pull request the reviewer already approved at its head, that GitHub still holds for review, is not asked for a verdict again.
 * The reviewer has answered; the question is why the approval does not count, and that belongs to `ceo`, not to a second look.
 * A draft is not ready, so GitHub holding it for review is its normal state: its approval is no question, and it keeps the reviewer's order.
 * @param pr the pull request
 * @param wait its review wait state
 * @param heads its review heads
 */
function approvalNotCountedOrderWhenHeld(pr: any, wait: "settled" | "running", heads: ReturnType<typeof reviewHeadsOf>) {
  if (wait === "settled" && pr.isDraft !== true && approvalNotCountedOf(pr, heads.all)) return approvalNotCountedOrder(pr, heads.key);
  return null;
}

/**
 * The head of a pull request whose checks are running when it adds no work to its predecessor, else `null`. Both patch ids must
 * have been read (`withPatchIds` reads them for a running head only): an unread patch is not an equal one, so a refused read falls back to
 * asking nothing until the checks settle, which is what this gate did before.
 * @param pr the pull request
 * @param wait its review wait state
 */
function unchangedRunningHead(pr: any, wait: "settled" | "running" | null): string | null {
  return wait === "running" && equivalentHeads(pr).length > 1 ? String(pr.headRefOid) : null;
}

/**
 * How long a pull request may sit with no checks at all before its owner is told. A real run appears within a minute of a
 * push, so this is not a race with CI; it is long enough that a quiet PR is a PR no workflow is coming for.
 */
export const CHECKLESS_QUIET_MINUTES = 30;

/**
 * PURE. The pull requests whose rollup is empty, quiet for `CHECKLESS_QUIET_MINUTES`, and not conflicting: the ones no other
 * order can ever reach. `reviewableHead` asks for a settled green head and reads an empty rollup as `null` ("not knowable yet"), so
 * `draftOrder` emitted nothing, `failingChecksOrder` needs red, and `stallReasonOf` files it `progressing`: nobody was ever told.
 *
 * A conflicting pull request is left to `pr-merge-conflict`, whose order says the same thing in better words (a conflicting branch gets no
 * `pull_request` run, so the rebase it asks for is also what starts CI). Absent is not empty: an unread rollup, a missing head or an
 * unparseable `updatedAt` is never an accusation. `updatedAt` is the age, because the list read has no push time and a push, a retarget
 * and a label all move it: the failure it can have is delay (a chatty PR is asked only once it falls quiet), never an order sent to an
 * author whose push CI has not picked up yet.
 *
 * Filed under `pr-checks-failing`, not a new cause, because the audience and the remedy are the same, and a cause is pinned by name in several guards.
 * @param prs the open pull requests
 * @param nowMs the clock, in milliseconds
 */
export function checklessPrOrders(prs: any[], nowMs: number = Date.now()) {
  return (prs ?? [])
    .filter((pr) => pr && Number.isFinite(Number(pr.number)) && isCheckless(pr, nowMs))
    .sort((a, b) => Number(a.number) - Number(b.number))
    .map(checklessOrder);
}

function isCheckless(pr: any, nowMs: number) {
  if (!pr.headRefOid || !Array.isArray(pr.statusCheckRollup) || pr.statusCheckRollup.length > 0) return false;
  if (conflictStateOf(pr) === CONFLICT_STATE.CONFLICTING) return false;
  const quietSince = Date.parse(String(pr.updatedAt ?? ""));
  return !Number.isNaN(quietSince) && nowMs - quietSince >= CHECKLESS_QUIET_MINUTES * MS_PER_MINUTE;
}

function checklessOrder(pr: any) {
  const head8 = String(pr.headRefOid).slice(0, 8);
  const { session, source } = ownerOfPr(pr);
  const ref = `pr-${subjectRef(pr.repoKey, pr.number)}`;
  const repoFlag = pr.repo ? ` --repo ${pr.repo}` : "";
  const remedy = `\`gh pr close ${pr.number}${repoFlag} && gh pr reopen ${pr.number}${repoFlag}\` (\`reopened\` is a trigger \`edited\` is not), or push a commit`;
  const what = `${subjectMention(pr)} at \`${head8}\` has NO CHECKS AT ALL, and has had none for ${CHECKLESS_QUIET_MINUTES} minutes of quiet: no workflow ran for this head, `
    + "so it is neither red nor green and the gate will NEVER offer it to a reviewer, which asks only of a settled green head. THE USUAL CAUSE is a RETARGET: "
    + "a workflow filtered to one base gives a pull request opened on another branch no run, and when that branch merges GitHub retargets it, "
    + "an `edited` event that may not start CI. ";
  return {
    session,
    ...deadOwnerFallback(session, what, remedy),
    cause: "pr-checks-failing",
    subject: ref,
    discriminator: `checkless-${head8}`,
    prompt: `${what}REMEDY, and it fires CI without a code change: ${remedy}. ${ownershipOf(pr, source, "remedy")}`,
    causeKey: `${session}/pr-checks-failing/${ref}/checkless/${head8}`,
  };
}

/**
 * What an order for a code-free remedy carries beside its owner: where it goes if that session no longer exists, and the words that tell the
 * fallback the remedy is its own to apply. Empty when the owner is the fallback.
 * @param session the owner the order is addressed to
 * @param what the order's account of the problem
 * @param remedy the code-free remedy
 */
function deadOwnerFallback(session: string, what: string, remedy: string) {
  if (session === DEAD_OWNER_FALLBACK) return {};
  return { fallback: DEAD_OWNER_FALLBACK, fallbackOnlyIfAbsent: true,
    fallbackPrompt: `${what}Its owner, \`${session}\`, NO LONGER EXISTS (no workspace carries that label), so this order reached you. The remedy needs no code, so apply it: ${remedy}.` };
}

/**
 * PURE. The pull requests GitHub holds for review that no order reached, quiet for `CHECKLESS_QUIET_MINUTES`. `unreached` is the caller's
 * list of pull requests for which `draftOrder` and `checklessPrOrders` both said nothing: this asks only whether one of them is a pull request
 * that should have been asked, and never repeats a reading those two made.
 *
 * The class is wider than one shape, so the population is defined by what it lacks and not by which check went missing: not a draft, not
 * conflicting (`pr-merge-conflict`'s), not held, not `awaiting-evidence`, GitHub says `REVIEW_REQUIRED`, and no order at all. `REFUSED`
 * is not here (`pr-review-blocked` reports it) and neither is an unreadable decision, which is not a statement about the pull request.
 *
 * Quiet is the later of `updatedAt` and the newest check timestamp, because a re-run started from the Actions page moves no `updatedAt`: a
 * run begun a minute ago on a pull request last touched an hour ago is not a pull request nobody is looking at. Like `isCheckless`, the
 * failure it can have is delay, and an unparseable time is never an accusation.
 *
 * Filed under `pr-checks-failing`, as the checkless one is, keyed `unordered` so it collides with neither that nor a red head's. An approved one is
 * `pr-approval-not-counted` instead: the same reach, a different question, and the approval is not a red build. When `required`
 * was read the order names the required checks absent from the rollup; when it was not, it says so rather than guessing which one went missing.
 * A pull request with no owner goes to `product-manager`, the first reader for the queue, not to the `ceo` rung `ownerOfPr` ends on.
 * @param unreached the pull requests no order reached
 * @param required the required checks, or `null`
 * @param nowMs the clock, in milliseconds
 */
export function unorderedPrOrders(unreached: any[], required: string[] | null, nowMs: number) {
  return (unreached ?? [])
    .filter((pr) => pr && Number.isFinite(Number(pr.number)) && isUnordered(pr, nowMs))
    .sort((a, b) => Number(a.number) - Number(b.number))
    .map((pr) => (approvalNotCountedOf(pr, equivalentHeads(pr)) ? approvalNotCountedOrder(pr, String(pr.headRefOid).slice(0, 8))
      : unorderedOrder(pr, required)));
}

/**
 * PURE. A pull request the reviewer approved at its head, that GitHub still holds as `REVIEW_REQUIRED`. The approval answers the question
 * the review was asked, so the reviewer's order is spent, and no red check is what holds it: a red head never reaches this, its order comes first.
 * `approvedAtHead` is `null` when the reviews were not read, and a null is never an accusation: only a read approval at one of the head's own
 * equivalent heads counts. Review state is read from `reviewDecision`, not from the approval alone, so an approval GitHub already counts is not this.
 * @param pr the pull request
 * @param heads the head's equivalent heads
 */
function approvalNotCountedOf(pr: any, heads: string[]): boolean {
  return reviewStateOf(pr).code === REVIEW_STATE.AWAITING_REVIEW && approvedAtHead(pr, heads) === true;
}

/**
 * The order for `approvalNotCountedOf`: addressed to `ceo`, the one reader no PR's owner holds, because the question is why GitHub does not
 * count an approval that is in hand, and the owner's branch cannot answer it. `ceo` is `UNOWNED_PR_SESSION`, the same session `ownerOfPr` ends
 * on for a PR nobody could name; the brief says this one is not nameless, only misread by the rules. It is filed under its own cause, never
 * `pr-checks-failing`, because nothing on the head is red and the remedy is not a push.
 * @param pr the pull request
 * @param discriminator the head the order is about
 */
function approvalNotCountedOrder(pr: any, discriminator: string) {
  const ref = `pr-${subjectRef(pr.repoKey, pr.number)}`;
  const head8 = String(pr.headRefOid ?? "").slice(0, 8);
  const what = `${subjectMention(pr)} at \`${head8}\` is APPROVED by a reviewer, and GitHub still holds it for review (\`REVIEW_REQUIRED\`): the approval is not counted. `
    + "Its checks are not red, so no owner's push fixes this, and the reviewer has already answered. ";
  return {
    session: UNOWNED_PR_SESSION,
    cause: "pr-approval-not-counted",
    subject: ref,
    discriminator,
    prompt: `${what}WORK OUT WHY: read the branch protection on the base and the review list. The reason is one of: a required review from a code owner or a second reviewer is missing; `
      + "an approval was dismissed or went stale; or the rule asks for a review this approval is not. Then route the PR to whoever can fix it (`" + SESSION_PREFIX + "<name>` on the PR), "
      + "or ask the reviewer for the missing approval. Do not merge it yourself.",
    causeKey: `${UNOWNED_PR_SESSION}/pr-approval-not-counted/${ref}/${discriminator}`,
  };
}

function isUnordered(pr: any, nowMs: number) {
  const isUnarmable = !pr.headRefOid || pr.isDraft === true || awaitingEvidence(pr) || !armabilityOf({ labels: labelsOf(pr) }).arm;
  if (isUnarmable) return false;
  if (conflictStateOf(pr) === CONFLICT_STATE.CONFLICTING) return false;
  if (reviewStateOf(pr).code !== REVIEW_STATE.AWAITING_REVIEW) return false;
  const quietSince = lastActivityMs(pr);
  return !Number.isNaN(quietSince) && nowMs - quietSince >= CHECKLESS_QUIET_MINUTES * MS_PER_MINUTE;
}

/**
 * @param pr the pull request
 * @returns the newest of `updatedAt` and every check's start and completion; NaN when `updatedAt` cannot be read
 */
function lastActivityMs(pr: any): number {
  const updated = Date.parse(String(pr.updatedAt ?? ""));
  if (Number.isNaN(updated)) return NaN;
  const stamps = (pr.statusCheckRollup ?? []).flatMap((c: any) => [c?.startedAt, c?.completedAt])
    .map((at: unknown) => Date.parse(String(at ?? ""))).filter((ms: number) => Number.isFinite(ms));
  return Math.max(updated, ...stamps);
}

function unorderedOrder(pr: any, required: string[] | null) {
  const head8 = String(pr.headRefOid).slice(0, 8);
  const owner = ownerOfPr(pr);
  const session = owner.source === "ceo" ? DEAD_OWNER_FALLBACK : owner.session;
  const ref = `pr-${subjectRef(pr.repoKey, pr.number)}`;
  const repoFlag = pr.repo ? ` --repo ${pr.repo}` : "";
  const remedy = `\`gh pr close ${pr.number}${repoFlag} && gh pr reopen ${pr.number}${repoFlag}\` (\`reopened\` starts CI, so the required check is produced), or push a commit`;
  const what = `${subjectMention(pr)} at \`${head8}\` is held by GitHub for review (\`REVIEW_REQUIRED\`) and the gate has raised NO order for it for ${CHECKLESS_QUIET_MINUTES} minutes of quiet: `
    + `no reviewer was asked, no failing check was reported, and it is not checkless. ${absentChecksSentence(pr, required)}`
    + "THE CASE THAT FOUND THIS (#3997) was a run that ended without producing `gate`: the one required check never appeared, so the head read as still running for ever. ";
  return {
    session,
    ...deadOwnerFallback(session, what, remedy),
    cause: "pr-checks-failing",
    subject: ref,
    discriminator: `unordered-${head8}`,
    prompt: `${what}REMEDY: ${remedy}. ${ownershipOf(pr, owner.source, "remedy")}`,
    causeKey: `${session}/pr-checks-failing/${ref}/unordered/${head8}`,
  };
}

/**
 * Which required checks the head does not carry, said only as far as the reading allows: a read list names them, an unread one says so.
 * @param pr the pull request
 * @param required the required checks, or `null`
 */
function absentChecksSentence(pr: any, required: string[] | null) {
  if (required === null) return "The required-check list was NOT read this tick, so which check is absent cannot be said. ";
  const present = newestPerName(pr.statusCheckRollup ?? []).map((c: any) => String(c?.name ?? c?.context));
  const absent = required.filter((name) => !present.includes(name));
  if (absent.length === 0) return "Every required check IS in the rollup, so the cause is not an absent one: read the rollup and the reviewer seat. ";
  return `The required check(s) ${absent.map((name) => `\`${name}\``).join(", ")} are ABSENT from its rollup, which carries ${present.length} other check(s). `;
}

/**
 * One order for the set of labelled pull requests that have said nothing for 48 hours, or none.
 *
 * The label is valid only with a stated evidence source, and the statement is a comment after the label was
 * applied -- so "no comment after it was applied" is the reading of "nobody said what this waits on". A
 * comment anywhere after the application counts, and that is deliberate: this asks whether the wait was
 * explained, and a stale-but-explained wait is `product-manager`'s to audit through the row, not this cause's
 * to re-ask (a judgment cause is keyed on state, so it is not repeated while the set is unchanged).
 *
 * `awaitingSince` unread, `comments` unread, or a comment whose time cannot be parsed is never an order:
 * absence of a reading is not a reading of absence. Keyed on the set of numbers and not on the ages, which
 * move every tick and would re-ask a question whose answer has not changed. Ordered to `product-manager`,
 * whose brief names holds and waits, in `greenUnarmedOrders`' one-order-for-the-set shape.
 * @param prs the open pull requests
 * @param now the clock, in milliseconds
 */
export function awaitingEvidenceStaleOrders(prs: any[], now: number = Date.now()) {
  const stale = prs.filter((pr) => awaitingEvidence(pr) && evidenceWaitUnexplained(pr, now))
    .sort((a, b) => Number(a.number) - Number(b.number));
  if (stale.length === 0) return [];
  const key = stale.map((pr) => subjectRef(pr.repoKey, pr.number)).join(".");
  const lines = stale.map((pr) => `  ${subjectMention(pr)}  carried \`${AWAITING_EVIDENCE_LABEL}\` for `
    + `${Math.floor((now - Date.parse(pr.awaitingSince)) / HOUR_MS)}h with no comment after it was applied`);
  return [{
    session: "product-manager",
    cause: "awaiting-evidence-stale",
    subject: "awaiting-evidence-stale",
    discriminator: key,
    prompt: `${stale.length} pull request(s) carry \`${AWAITING_EVIDENCE_LABEL}\` and nobody has said what they wait `
      + `on for more than ${AWAITING_EVIDENCE_QUIET_HOURS}h:\n${lines.join("\n")}\n`
      + "The label means the done-when needs an external run whose evidence is not posted yet, and it is valid "
      + "only with that source STATED. WHAT WOULD CLEAR IT: the evidence is posted and the label is removed "
      + "(`gh pr edit <n> --remove-label awaiting-evidence`) -- removing it IS posting the evidence -- or the "
      + "author says on the PR what it waits on and who owns that run. If nobody owns it, the label is hiding a "
      + "stalled PR: route it to the row's owner, or to `orchestrator` when the run is a fleet or lab one. "
      + `It is NOT \`${BLOCKED_LABEL}\`, which has no referent.`,
    causeKey: `product-manager/awaiting-evidence-stale/${key}`,
  }];
}

/**
 * Whether a labelled pull request has been quiet since the label went on for longer than the bound.
 * @param pr the labelled pull request
 * @param now the clock, in milliseconds
 */
function evidenceWaitUnexplained(pr: any, now: number) {
  const since = Date.parse(String(pr.awaitingSince ?? ""));
  if (Number.isNaN(since) || !Array.isArray(pr.comments)) return false;
  if (now - since <= AWAITING_EVIDENCE_QUIET_MS) return false;
  return !pr.comments.some((comment: any) => {
    const at = Date.parse(String(comment?.createdAt ?? ""));
    return Number.isNaN(at) || at > since;
  });
}
