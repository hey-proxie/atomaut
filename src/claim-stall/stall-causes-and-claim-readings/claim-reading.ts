/** The reading of one claim, or why it is left alone: the clock, the idle-claimant overlay, the answers to a nudge, the wait a holder declared, and the release of a claim that names no git object. */

import { redOwnPrs, idleClaimantReading, idleLimitMs, MAX_UNANSWERED_NUDGES } from "../../claims/idle-claimant.ts";
import type { IdleReading } from "../../claims/idle-claimant.types.ts";
import { brokenChecks } from "../../pulls/red-pr.ts";
import { Unreadable } from "./git-reads.ts";
import { STALL_INTERVAL_MS } from "./stall-constants.ts";
import { latest, prMention } from "./claim-dating.ts";
import { goneReading, goneWithOpenPrReading } from "./gone-holder-reading.ts";
import { rememberedNudge, secondReading } from "./nudge-second-reading.ts";
import type { ClaimFacts, Reading, ReadingContext } from "./claim-types.types.ts";
import type { CreatedAtPr, IdleAgainArguments, TreesRead, WithRedChecks } from "./claim-reading.types.ts";

/**
 * The reading of one claim, or why it is left alone: {@link clockReading}'s, and then -- for a claim it called `pr-owned` or `moving` -- the
 * IDLE-CLAIMANT overlay (#2999). Those two are the only readings that never asked what the holder is waiting for: every other reading
 * (a nudge, a release, a declared wait, a hold, a vacating session) has already decided.
 *
 * THE OVERLAY'S ORDER, AND WHY. A DECLARED FIELD ANSWERS EVERYTHING, so a holder carrying one is left on the clock's reading (which also drops
 * a remembered nudge: the holder answered it). Otherwise a remembered nudge that nothing has moved since is the SECOND reading, whatever the
 * holder's status is NOW -- a nudge wakes its holder, so by the next tick it is `working`, and a memory dropped on that tick would never reach
 * a release. Only then the idle clock: a first stall is the nudge, and a holder idle but short of N is `idle-watch`, which is how the first
 * idle tick is remembered (`herdr` reports a status and never since when).
 *
 * AN OPEN PULL REQUEST OF THE HOLDER'S IS NEVER A NUDGE (agent-org#805). The clock reads it `pr-owned`, and this overlay re-reads that reading, so the order of
 * the two is what decides: a `pr-owned` holder is returned as it is, whatever its idle time, its declaration and the age of the pull request, and nothing
 * here or in the clock types a claim-stalled order for a row with one open. The ruling is the row's, not the clock's: #4017 let a pull request be nudged
 * once it was two hours old, and a row with an open closing pull request must type no claim-stalled order at all.
 *
 * The stopped clock is for a claim that names a branch: a `Claimed-nothing:` claim keeps N, since it is idle at its prompt by design.
 * @param facts what the claim record, the row and the holder's pull requests say
 * @param context the reading's context
 * @param context.now the tick's time
 * @param context.restartAt when the gate last restarted, or null
 * @param context.nudge the nudge the claim holds, or null
 * @param context.agents the herdr listing's agents, or null when it could not be read
 * @param context.goneSince when the holder was first seen gone, or null
 * @param context.idleSince when the holder was first seen idle, or null
 * @param context.intervalMs the stall interval, defaulting to STALL_INTERVAL_MS
 */
function overlayReading(facts: ClaimFacts, context: ReadingContext): Reading {
  const base = clockReading(facts, context);
  if (base.kind !== "pr-owned" && base.kind !== "moving") return base;
  const isRed = facts.nothing !== true && redOwnPrs(withRedChecks(facts.ownPrs)).length > 0;
  if (!isRed && facts.openPrs > 0) return base;
  const idle = idleClaimantReading(idleArgumentsOf(facts), context);
  if (idle.kind === "waiting") return base;
  const isCounted = facts.openPrs > 0 && facts.nothing !== true;
  const held = heldNudgeOf(facts, idle, context);
  if (held !== null) return !isCounted && held.kind === "nudged" ? idleAgainReading({ held, idle, facts, context }) : held;
  return idleTailOf(idle, context) ?? base;
}

/**
 * The idle-claimant reading's argument: the session, the holder's pull requests with their red checks, whether anything is built, the declaration when the
 * regime is on (#460), and the wait kinds the claim names. A declaration turns the regime on, in which an idle holder with no fresh and still-true declaration is stalled at M, and a young pull request of its own is no excuse.
 * @param facts what the claim record, the row and the holder's pull requests say
 */
function idleArgumentsOf(facts: ClaimFacts): Parameters<typeof idleClaimantReading>[0] {
  const isRegime = facts.declared !== undefined && facts.nothing !== true;
  return { session: facts.session, prs: withRedChecks(facts.ownPrs), built: facts.nothing !== true,
    ...(isRegime ? { declared: facts.declared } : {}),
    waitKinds: [...(facts.waitKind ? [facts.waitKind] : []), ...(facts.blockedBy.length > 0 ? ["blocked-by"] : [])] };
}

/**
 * The nudge a claim holds, if any: a counted holder's is answered per stall (a11ign#4437), one held without a counted holder is the remembered nudge's second reading.
 * @param facts what the claim record and the row say
 * @param idle the idle reading the overlay took
 * @param context the reading's context: the clock, the nudge and the tick's time
 * @returns the held reading, or `null` when no nudge is outstanding
 */
function heldNudgeOf(facts: ClaimFacts, idle: IdleReading, context: Parameters<typeof claimReading>[1]): Reading | null {
  const isCounted = facts.openPrs > 0 && facts.nothing !== true;
  return context.nudge === null ? null : (isCounted ? unansweredNudges(facts, idle, context) : rememberedNudge(facts, context));
}

/**
 * The reading an idle claim takes when no nudge is outstanding: a stalled claim is nudged once more, a watching one keeps its watch, and an unknown
 * one watches from the remembered idle time (#743).
 * @param idle the idle reading the overlay took
 * @param context the reading's context: the clock and the remembered idle time
 * @returns the reading, or `null` when the clock's base reading stands
 */
function idleTailOf(idle: IdleReading, context: Parameters<typeof claimReading>[1]): Reading | null {
  if (idle.kind === "stall") return { kind: "nudge", idle: true, lastMoveAt: context.now - idle.idleMs, idleMs: idle.idleMs };
  if (idle.kind === "watching") return { kind: "idle-watch", since: idle.since };
  if (idle.kind === "unknown" && context.idleSince !== null && context.idleSince !== undefined) return { kind: "idle-watch", since: context.idleSince };
  return null;
}

/**
 * (agent-org#743) A HOLDER'S OWN PULL REQUESTS, each with `failingChecks`: the names `red-pr.ts`'s `brokenChecks` finds on its rollup (the newest run of each name, a
 * `hold:`'s own two jobs left out). `idleClaimantReading`, `idleLimitMs` and `redOwnPrs` read that field and nothing of the rollup.
 * @param prs @returns {any[]}
 */
export function withRedChecks<T extends object>(prs: T[] | undefined = []): WithRedChecks<T> {
  return prs.map((pr) => ({ ...pr, failingChecks: [...new Set(brokenChecks(pr as never).map((check) => check.name))] }));
}

/**
 * (agent-org#860, a11ign#4957 cause 3) A NUDGED HOLDER THAT IS IDLE AGAIN. The chairman's rule is that a second idle period after the nudge files an incident, and the
 * only writer was a RELEASE carrying `nudgedAt`: a holder with a pull request is never released (#2999), a `Claimed-nothing:` claim is never released (#3407) and
 * a keyed row's release is withheld, so each read `nudged` for good and left no line. The run is counted from the later of its own first idle tick and the nudge's DELIVERY,
 * so a holder idle before the nudge reached it, or one the nudge never reached, is not "idle again" yet. `idleSince` is kept in the memory (`memoryOf`) and dropped the
 * tick the holder is not idle, so a holder that worked in between starts the period over. A declared wait (`idle.kind` `waiting`) never gets here, the overlay having
 * returned before the nudge is read, which is the "no declaration" half. NOT READ HERE, AND SAID: "no wake since the nudge" -- a later order to the holder is not
 * subtracted, so one wake after the nudge does not excuse the holder; the gate sends none while a nudge is outstanding.
 * @param args the nudged reading, the idle reading, the facts and the context, each named below
 * @param args.held the nudged reading whose holder may be idle again
 * @param args.idle the idle reading the overlay took
 * @param args.facts what the claim record, the row and the holder's pull requests say
 * @param args.context the reading's context: the clock, the nudge and the tick's time
 */
function idleAgainReading({ held, idle, facts, context }: IdleAgainArguments): Reading {
  if (idle.kind !== "watching" && idle.kind !== "stall") return held;
  const limit = idleLimitMs({ built: facts.nothing !== true, prs: withRedChecks(facts.ownPrs),
    ...(facts.declared === undefined || facts.nothing === true ? {} : { declared: facts.declared }) });
  const runStart = held.deliveredAt === null ? idle.since : Math.max(idle.since, held.deliveredAt);
  const isAgain = held.deliveredAt !== null && context.now - runStart >= limit;
  return { ...held, idleSince: idle.since, ...(isAgain ? { idleAgain: true as const } : {}) };
}

/**
 * (agent-org#743, a11ign#4437) THE NUDGES A HOLDER WITH A PULL REQUEST OPEN HAS LEFT UNANSWERED, COUNTED PER STALL. Until now such a holder read `nudged` for good: the
 * second reading never releases a holder whose pull request is open (#2999, `secondReading`), so a holder idle on a red pull request for ten hours was told once and
 * kept its slot. THE STALL ENDS ON PROGRESS, and progress is the row's definition and not the clock's: a commit on the branch, a pull request opened, a head moved
 * (a push), or the claim taken again, after the latest nudge. A comment or a changed file is a move for {@link clockReading}'s 120 minutes and is NOT one here, because a
 * holder that answers every nudge with a row comment is the one this exists for. Progress returns `null`, which is a FIRST reading again: the memory is replaced by a
 * fresh nudge numbered 1, or dropped when the holder is working.
 *
 * AN UNANSWERED NUDGE is {@link idleAgainReading}'s `idleAgain`: delivered, then a full idle period with no wait field and nothing declared. The first and second are
 * followed by the next nudge (NUMBERED, `count`, and carrying the one it supersedes as `unanswered` so the failure ledger still files one event per unanswered nudge);
 * THE THIRD IS FOLLOWED BY THE RELEASE, the same `stalled` release the no-pull-request path performs, with the pull request left as it is (no `openPrs`, so no
 * `answer:` and the row goes back to the pool as the release always did). A nudge that was not DELIVERED is not unanswered, and one that cannot be delivered holds the
 * claim as it did before this: the count adds a release and removes none.
 * @param facts what the claim record, the row and the holder's pull requests say
 * @param idle the idle reading the overlay took
 * @param context the reading's context: the clock, the nudge and the tick's time
 */
function unansweredNudges(facts: ClaimFacts, idle: IdleReading, context: ReadingContext): Reading | null {
  const nudge = context.nudge as NonNullable<typeof context.nudge>;
  if (hasProgressedSince(nudge.nudgedAt, facts, context)) return null;
  const count = nudge.count ?? 1;
  const lastMoveAt = (latest([facts.claimedAt, facts.comment, facts.commit(), facts.push(), context.restartAt]) as number);
  const told = idleAgainReading({ held: { kind: "nudged", nudgedAt: nudge.nudgedAt, deliveredAt: nudge.deliveredAt, lastMoveAt, ...(nudge.idle === true ? { idle: true } : {}),
    ...(count > 1 ? { count } : {}) }, idle, facts, context });
  if (told.kind !== "nudged" || told.idleAgain !== true || idle.kind !== "stall") return told;
  if (count >= MAX_UNANSWERED_NUDGES) return { kind: "release", why: "stalled", lastMoveAt, idleMs: idle.idleMs, nudgedAt: nudge.nudgedAt, idle: true, count, idleSince: idle.since };
  return { kind: "nudge", idle: true, lastMoveAt: context.now - idle.idleMs, idleMs: idle.idleMs, count: count + 1, unanswered: nudge.nudgedAt };
}

function hasProgressedSince(nudgedAt: number, facts: ClaimFacts, context: ReadingContext): boolean {
  const opened = (facts.ownPrs ?? []).map((pr) => Date.parse(String((pr as CreatedAtPr).createdAt ?? ""))).filter(Number.isFinite);
  const progress = latest([facts.claimedAt, facts.commit(), facts.push(), context.restartAt, ...opened]);
  return progress !== null && nudgedAt <= progress;
}

/**
 * The CLOCK'S reading of one claim (#2470), or why it is left alone; {@link claimReading} adds the idle-claimant overlay (#2999) on top.
 *
 * ORDER IS THE DESIGN. A row with an OPEN PULL REQUEST is not this cause's: the PR-stage causes (`draft-awaiting-verdict`,
 * `pr-review-blocked`, `pr-green-unarmed`, `pr-merge-conflict`, `awaiting-evidence-stale`) each wake the author for an
 * actionable state, and a PR waiting on somebody else is not the holder stalling. THE ONE EXCEPTION IS A HOLDER THAT IS GONE (#3048): "owned
 * by a pull request" is not "owned by somebody", and the PR-stage causes wake an author who no longer exists, so every order to it is
 * `UNDELIVERED` on every tick for good. {@link goneWithOpenPrReading} releases it, and the row is HELD for `product-manager`, not returned to
 * the pool. A merged pull request whose row stayed
 * open is (10). An open `blockedBy` edge is (8) and NOT a wait to be respected, because a holder with nothing built has
 * nothing to protect. Only then a DECLARED wait (`answer:<session>`, a future `Not-before`, `needs:chairman`) -- data the
 * org already reads, so the row said why it is quiet. THE SESSION'S OWN STATUS IS NOT AN INPUT, and that is #2407's case:
 * `worker-7` was BUSY, on another row.
 *
 * THE CLOCK STARTS NO EARLIER THAN THE RESTART (11f): a session the outage silenced must not be nudged and then released
 * for a stall the gate itself caused and has not yet answered.
 *
 * THE SESSION'S EXISTENCE IS CHECKED BEFORE EVERYTHING BELOW BLOCKEDBY/WAITING (#2747): a gone session will never act
 * on a declared wait or a stale edge either, and #2623's own case (no open PR, no declared wait) is the ordinary shape
 * a merely-quiet claim was mistaken for. It runs AFTER `mergedReading`, because a merged `Closes: none` PR is a more
 * specific, positive outcome that deserves its own message even from a holder that has since closed its workspace.
 *
 * @param facts what the claim record, the row and the holder's pull requests say
 * @param context the reading's context: the clock, the nudge, the restart time and the interval
 */
function clockReading(facts: ClaimFacts, context: Parameters<typeof claimReading>[1]): Reading {
  if (facts.openPrs > 0) return goneWithOpenPrReading(facts, context) ?? { kind: "pr-owned" };
  const landed = mergedReading(facts);
  if (landed !== null) return landed;
  const gone = goneReading(facts, context);
  if (gone !== null) return gone;
  if (facts.blockedBy.length > 0) return blockedReading(facts);
  if (facts.waiting !== null) return waitReading(facts, facts.waiting);
  return quietClaimReading(facts, context);
}

function quietClaimReading(facts: ClaimFacts, context: ReadingContext): Reading {
  const interval = context.intervalMs ?? STALL_INTERVAL_MS;
  const cheap = (latest([facts.claimedAt, facts.comment, facts.commit(), facts.push(), context.restartAt]) as number);
  if (context.now - cheap < interval) return { kind: "moving", lastMoveAt: cheap };
  const lastMoveAt = (latest([cheap, facts.file()]) as number);
  if (context.now - lastMoveAt < interval) return { kind: "moving", lastMoveAt };
  const second = secondReading(facts, context, lastMoveAt);
  if (second !== null) return second;
  return { kind: "nudge", lastMoveAt, idleMs: context.now - lastMoveAt };
}

/**
 * (10) A merged pull request on the claimed branch, no open one, nothing at risk: the work LANDED and the row stayed open
 * (`Closes: none`), so the instance is done and the ruling about the row is `product-manager`'s. A merge that WOULD count from the claim record but whose
 * session label could not be dated is `holding` and says why (#4789): a release is the act that closes a workspace, so the read that could not be made
 * never takes it.
 * @param facts @returns {Reading | null}
 */
function mergedReading(facts: ClaimFacts): Reading | null {
  if (facts.mergedHeld !== undefined) return { kind: "holding", why: facts.mergedHeld };
  if (facts.mergedPr === null) return null;
  const work = facts.work();
  if (work.state !== "none") {
    return { kind: "holding", expected: work.state !== "unknown",
      why: `${prMention(facts.mergedPr.number, facts.mergedPr.repoKey)} merged, but ${work.state === "unknown" ? `the worktree could not be read${work.why === undefined ? "" : ` (${work.why})`}` : `the holder still has ${work.dirty} dirty file(s) and ${work.unpushed} unpushed commit(s)${treesRead(work)}`}` };
  }
  return { kind: "release", why: "merged", lastMoveAt: null, idleMs: null, nudgedAt: null, mergedPr: facts.mergedPr.number,
    ...(facts.mergedPr.repoKey ? { mergedPrRepoKey: facts.mergedPr.repoKey } : {}),
    ...(facts.mergedPr.repoKey && facts.mergedPr.head ? { mergedPrHead: facts.mergedPr.head } : {}) };
}

/**
 * @param work @returns {string} the worktrees of the pull request's repository that were read, for a line naming where the work is
 * @param work.trees the list of string
 */
function treesRead(work: TreesRead): string {
  return work.trees === undefined || work.trees.length === 0 ? "" : `, in ${work.trees.join(", ")}`;
}

/**
 * (8) An OPEN `blockedBy` edge and a holder holding nothing: released at once, no nudge. A holder that has built something
 * keeps the claim (its edge arrived while it held the row, and `claimed-row-amended` is what tells it).
 * @param facts @returns {Reading}
 */
function blockedReading(facts: ClaimFacts): Reading {
  const work = facts.work();
  if (work.state !== "none") {
    return { kind: "holding", expected: work.state !== "unknown", why: work.state === "unknown" ? "blocked, and the worktree could not be read"
      : `blocked, but the holder has ${work.dirty} dirty file(s) and ${work.unpushed} unpushed commit(s)` };
  }
  return { kind: "release", why: "blocked", lastMoveAt: null, idleMs: null, nudgedAt: null, edges: facts.blockedBy };
}

/**
 * The declared waits a holder CANNOT FINISH THROUGH (#4637, class `row-not-finishable`): a future reading or date (`not-before`), another actor's act
 * (`answer:<other session>`, `needs:chairman`) and another row's result (a `Waiting-for:` on a row). `fleet-hold` is NOT one: it says the holder's own captures
 * own the workers, so it is the holder's wait to keep. `answer:<the holder>` never reaches here (`declaredWaitOf` drops it: the row is waiting on the holder).
 */
export const WAIT_RELEASE_KINDS: readonly string[] = Object.freeze(["not-before", "answer", "chairman", "blocked-by"]);

/**
 * A DECLARED wait, and what the holder may do about it. Release (8)'s logic applied to every wait the claimant cannot finish through: a holder
 * that holds NOTHING (the {@link workAtRisk} predicate (8) uses: no dirty file, no unpushed commit; and `clockReading` already returned `pr-owned` for an open
 * pull request) has nothing to protect, and keeping the claim only holds an engineer slot and its Region for the length of the wait. A holder
 * that holds work, or whose tree cannot be read, keeps today's `waiting` reading: the work is its own to ship, and an unreadable tree is not "nothing".
 * A kind this does not know (or a fact built without one) stays `waiting`, so a new kind of wait cannot start releasing by accident.
 * @param facts @param {string} waiting @returns {Reading}
 */
function waitReading(facts: ClaimFacts, waiting: string): Reading {
  const kept: Reading = { kind: "waiting", waiting };
  if (facts.waitKind === undefined || facts.waitKind === null || !WAIT_RELEASE_KINDS.includes(facts.waitKind)) return kept;
  if (facts.work().state !== "none") return kept;
  return { kind: "release", why: "wait", lastMoveAt: null, idleMs: null, nudgedAt: null, waiting };
}

/**
 * `claimReading` that a read which will not answer cannot crash and cannot turn into a release: the thunks reach git, and
 * git that fails is `holding`, the reading that emits nothing and keeps the row's nudge memory out of it.
 * @param facts what the claim record, the row and the holder's pull requests say
 * @param context the reading's context: the clock, the nudge, the restart time and the herdr listing
 */
export function readClaim(facts: ClaimFacts, context: Parameters<typeof claimReading>[1]): Reading {
  try {
    return claimReading(facts, context);
  } catch (error) {
    if (error instanceof Unreadable) return { kind: "holding", why: error.message };
    throw error;
  }
}

/**
 * (#3407) THE READING OF ONE CLAIM, with the one thing no reading may do to a `Claimed-nothing:` claim taken off it: RELEASE it. A claim that names no
 * git object (a host act, a fleet or lab reading, a hand-claim) holds nothing the release's "holds nothing built" can be said of, because its work is not
 * a commit; the clock can only ask its holder, so a stalled one stays `nudged` (the nudge is sent once, and its memory kept) and every other release
 * is `holding`, EXPECTED and so silent -- a line said every tick about it is the defect this row removes. Releasing one is a ruling for `product-manager`.
 * @param facts what the claim record, the row and the holder's pull requests say
 * @param context the reading's context, as the overlay takes it
 */
export function claimReading(facts: ClaimFacts, context: Parameters<typeof overlayReading>[1]): Reading {
  const reading = overlayReading(facts, context);
  if (facts.nothing !== true || reading.kind !== "release") return reading;
  if (reading.why === "stalled" && reading.nudgedAt !== null) {
    return { kind: "nudged", nudgedAt: reading.nudgedAt, deliveredAt: context.nudge?.deliveredAt ?? null, lastMoveAt: (reading.lastMoveAt as number),
      ...(reading.idle ? { idle: true } : {}) };
  }
  return { kind: "holding", expected: true, why: `a claim that names no branch or worktree is never released (${reading.why})` };
}
