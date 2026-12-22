/**
 * Split out of `src/claim-stall/stall-causes-and-claim-readings.ts` so every part stays within 500 lines (max-lines burndown, module 33 declarations).,Moved: CLAIM_STALLED, CONTINUATION_CAUSES, DONE_FOOTER, GONE_CONFIRM_MS, INTERRUPTED_SETTLE_MS, MAX_CONTINUATIONS, RESTART_RESEND_WINDOW_MS, Reading, STALL_STATE_FILE, STALL_UNTOLD_RELEASE_MS, WAIT_RELEASE_KINDS, blockedReading, claimReading, clockReading, gitInvocation, goneReading, goneWithOpenPrReading, heldNudgeOf, holdsNoAgent, idleAgainReading, idleArgsOf, idleTailOf, latest, mergedReading, overlayReading, readClaim, readJsonObject, rememberedNudge, secondReading, treesRead, unansweredNudges, waitReading, withRedChecks. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { readFileSync } from "node:fs";
import { listingIsComplete } from "../herdr-agents.ts";
import {
  idleClaimantReading, idleLimitMs, redOwnPrs, MAX_UNANSWERED_NUDGES, type IdleReading,
} from "../idle-claimant.ts";
import { brokenChecks } from "../red-pr.ts";
import {
  MINUTE_MS, STALL_INTERVAL_MS, Unreadable, prMention,
} from "./stall-causes-and-claim-readings-m1.ts";
import type { ClaimFacts } from "./stall-causes-and-claim-readings-m1.ts";

/**
 * The cause a nudge and a release both carry. One cause: the answer is an ACTION, never a question. THE ORDERS BELOW SPELL IT
 * AS A LITERAL, not through this constant, because `worker-profile.test.ts` finds the causes the gate emits by scanning for
 * `cause: "<name>"` -- and a test pins that the two spellings are the same string.
 */
export const CLAIM_STALLED = "claim-stalled";

/**
 * THE CAUSES THAT REPEAT AN ORDER TO A WORKER ON ITS OWN CLAIM (#4070, #4055 move 2): each is a "go back to your work" order, and each costs a
 * full-context turn. The count of these per claim is what {@link MAX_CONTINUATIONS} caps. Spelled as strings, not read from the gate, for the
 * reason {@link CLAIM_STALLED} gives.
 */
export const CONTINUATION_CAUSES = Object.freeze([CLAIM_STALLED, "pr-checks-failing", "pr-review-blocked", "answer-label-unexplained"]);

/**
 * THE nTH GATE ORDER TO ONE CLAIM GOES TO `orchestrator`, NOT TO THE WORKER AGAIN: three, the report's "two or three" at its upper end. A worker
 * sent the same kind of reminder twice and still not moving is not helped by a third copy of it; someone who can see why must. The row takes the
 * report's upper figure because the A/B cannot tell a cap that is too tight from a worker that needed the order, and escalating earlier would
 * hide the second. A reading to change it from is the A/B's own (continuations per claim, median and p90), not an opinion.
 */
export const MAX_CONTINUATIONS = 3;

/**
 * HOW LONG A NUDGE MAY GO UNDELIVERED before the claim is released anyway: twice N, counted from the nudge. A release is on the SECOND reading,
 * and the second reading is only fair to a holder that was TOLD: the nudge is offered every tick until the wake ledger records it delivered, and
 * the grace runs from THAT delivery (`claimReading`). A holder that is never wakeable -- `working` for hours, out of allowance, or gone -- would
 * otherwise hold the row for ever, so after this long the claim is released without the nudge having reached it; the work is kept either way.
 */
export const STALL_UNTOLD_RELEASE_MS = 2 * STALL_INTERVAL_MS;

/**
 * How long a pane must have been silent, with `Interrupted` as its last line, before it is RESUMED. Claude Code prints the same sentence when a
 * PERSON presses Esc as when the process under it was killed, and a person who stopped a session is about to type: resuming it two minutes later
 * would undo a deliberate stop. A killed pane stays interrupted for ever, so a wait costs the killed case only time. CHOSEN, NOT MEASURED: ten
 * minutes is long enough for a person to act and short beside the hours a killed session otherwise sits.
 */
export const INTERRUPTED_SETTLE_MS = 10 * MINUTE_MS;

/**
 * How long a claimed row's session must be ABSENT FROM A COMPLETE herdr LISTING before it is read as GONE, not merely
 * quiet (#2747). CHOSEN, NOT MEASURED: a genuinely closed workspace never reappears, so a wait costs only the false
 * case -- a listing that "dropped only some workspaces and happened to keep both [standing] panes"
 * ({@link listingIsComplete}'s own caveat, taken from #2465's measured shape of that exact failure). Ten minutes is a
 * handful of ticks (a tick is about two minutes), so ANY reappearance clears it before it matures, and it is still
 * far short of {@link STALL_INTERVAL_MS} -- the point of #2747 is not waiting hours for a hand-run `row-claim decline`.
 */
export const GONE_CONFIRM_MS = 10 * MINUTE_MS;

/**
 * The window before a `herdr.service` restart in which a delivery is presumed KILLED if its target made no move.
 *
 * MEASURED (2026-09-25, `worker-capture`, from the wake ledger itself): 1,352 cause deliveries that were
 * ANSWERED -- the cause stopped being emitted, which `endedRuns` records as a `RESET` line -- read from the first delivery
 * in the run to the `RESET`. p50 4.0 min, p75 9.9, p90 61.5, p95 225. 60 minutes is p89.9: 1,216 of 1,352. A delivery
 * older than that at the moment of a restart has had longer than nine in ten answered orders ever took, so no move by then
 * is far likelier to be "ignored" than "killed". The 68-second case that started this row is one point in it.
 * NOT MEASURED, AND SAID SO: the handoff queue records when an order was delivered and never when it was answered, so the
 * authored half of the population has no latency here -- the window is taken from the derived half and applied to both.
 */
export const RESTART_RESEND_WINDOW_MS = 60 * MINUTE_MS;

/** The nudge memory, the kept-worktree records and the last restart acted on: beside the wake ledger. */
export const STALL_STATE_FILE = "claim-stalls.json";

/**
 * Claude Code's own turn-completion footer (`✻ Cooked for 1m 28s · done 9:57`, `✻ Baked for 7s · done 9:56`, one of
 * several whimsical verbs behind a spinner glyph that is not worth enumerating) -- printed ABOVE the input box after
 * a turn the process itself ended normally, unlike an interrupted (killed) pane's, which has nothing after its last
 * line because the process never got to print one. A thrash ends the turn the same way an ordinary completion does
 * (Claude Code's own query loop `yield`s the message, logs it, then returns -- the same shape as any other in-band
 * error), so THIS is what actually sits last above the box, not the message itself; `paneThrashed` must look past it.
 * The stable part is `done H:MM`, observed live in this same session multiple times -- not the verb, which varies.
 */
export const DONE_FOOTER = /\bdone \d{1,2}:\d{2}\b/;

/**
 * THE ARGV, with `--no-optional-locks` where git accepts it: a GLOBAL option, before the subcommand. It is not a `status` flag -- `git status
 * --no-optional-locks` exits 129 (usage), which the first live run of this code found (the fakes in the tests answered any argv). It is on EVERY read,
 * and the reason is `status`'s: a plain one REFRESHES THE INDEX, and the index's mtime would be a "file change" caused by this very read.
 * @param dir @param {string[]} args @returns {string[]}
 */
export function gitInvocation(dir: string, args: string[]): string[] {
  return ["-C", dir, "--no-optional-locks", ...args];
}

export type Reading = { kind: "moving", lastMoveAt: number } | { kind: "pr-owned" } | { kind: "waiting", waiting: string } | { kind: "nudge", lastMoveAt: number, idleMs: number, idle?: boolean, count?: number, unanswered?: number } | { kind: "nudged", nudgedAt: number, deliveredAt: number | null, lastMoveAt: number, idle?: boolean, idleSince?: number, idleAgain?: true, count?: number } | { kind: "idle-watch", since: number } | { kind: "vacating", since: number } | { kind: "release", why: "stalled" | "blocked" | "merged" | "gone" | "closed" | "wait", lastMoveAt: number | null, idleMs: number | null, nudgedAt: number | null, edges?: number[], waiting?: string, mergedPr?: number, mergedPrRepoKey?: string, mergedPrHead?: string, openPrs?: number[], openPrRepoKeys?: (string | undefined)[], since?: number, idle?: boolean, interrupt?: boolean, count?: number, idleSince?: number } | { kind: "holding", why: string, expected?: boolean };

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
 * @returns
 */
function overlayReading(facts: ClaimFacts, ctx: {
        now: number; restartAt: number | null; nudge: { nudgedAt: number; deliveredAt: number | null; idle?: boolean; count?: number; } | null;
        agents?: { label: string; status: string; }[] | null; goneSince?: number | null; idleSince?: number | null; intervalMs?: number;
    }): Reading {
  const base = clockReading(facts, ctx);
  if (base.kind !== "pr-owned" && base.kind !== "moving") return base;
  // (agent-org#805) AN OPEN PULL REQUEST OF THE HOLDER'S IS NEVER A NUDGE, except a RED one: the red-check nudge (`redCheckNudgePrompt`) is the one exception the
  // #1151 ruling names, because it exists for an open, red pull request. Everything below that is a counted nudge is reached by a red holder only.
  const red = facts.nothing !== true && redOwnPrs(withRedChecks(facts.ownPrs)).length > 0;
  if (facts.openPrs > 0 && !red) return base;
  // #458: THE STOPPED CLOCK is for a claim that names a branch; a `Claimed-nothing:` claim keeps N (it is idle at its prompt by design).
  // #460: `declared` is what the worker's last turn ended on, read by the gate for a claim that names a branch. Its presence turns the DECLARATION REGIME on, in
  // which an idle holder with no fresh and still-true declaration is stalled at M, a young pull request of its own no excuse (it should have declared `waiting-ci`).
  const idle = idleClaimantReading(idleArgsOf(facts), ctx);
  if (idle.kind === "waiting") return base;
  // (agent-org#743) A HOLDER WITH A PULL REQUEST OPEN IS COUNTED, one without it is the second reading's (below): the two paths do not meet. Only a red one reaches here (above).
  const counted = facts.openPrs > 0 && facts.nothing !== true;
  const held = heldNudgeOf(facts, idle, ctx);
  if (held !== null) return held.kind === "nudged" && !counted ? idleAgainReading(held, idle, facts, ctx) : held;
  return idleTailOf(idle, ctx) ?? base;
}

/**
 * The idle-claimant reading's argument: the session, the holder's pull requests with their red checks, whether anything is built, the declaration when the
 * regime is on (#460), and the wait kinds the claim names.
 * @param facts what the claim record, the row and the holder's pull requests say
 * @returns the first argument of `idleClaimantReading`
 */
function idleArgsOf(facts: ClaimFacts): Parameters<typeof idleClaimantReading>[0] {
  const regime = facts.declared !== undefined && facts.nothing !== true;
  return { session: facts.session, prs: withRedChecks(facts.ownPrs), built: facts.nothing !== true,
    ...(regime ? { declared: facts.declared } : {}),
    waitKinds: [...(facts.waitKind ? [facts.waitKind] : []), ...(facts.blockedBy.length > 0 ? ["blocked-by"] : [])] };
}

/**
 * The nudge a claim holds, if any: a counted holder's is answered per stall (a11ign#4437), one held without a counted holder is the remembered nudge's second reading.
 * @param facts what the claim record and the row say
 * @param idle the idle reading the overlay took
 * @param ctx the reading's context: the clock, the nudge and the tick's time
 * @returns the held reading, or `null` when no nudge is outstanding
 */
function heldNudgeOf(facts: ClaimFacts, idle: IdleReading, ctx: Parameters<typeof claimReading>[1]): Reading | null {
  const counted = facts.openPrs > 0 && facts.nothing !== true;
  return ctx.nudge === null ? null : counted ? unansweredNudges(facts, idle, ctx) : rememberedNudge(facts, ctx);
}

/**
 * The reading an idle claim takes when no nudge is outstanding: a stalled claim is nudged once more, a watching one keeps its watch, and an unknown
 * one watches from the remembered idle time (#743).
 * @param idle the idle reading the overlay took
 * @param ctx the reading's context: the clock and the remembered idle time
 * @returns the reading, or `null` when the clock's base reading stands
 */
function idleTailOf(idle: IdleReading, ctx: Parameters<typeof claimReading>[1]): Reading | null {
  if (idle.kind === "stall") return { kind: "nudge", idle: true, lastMoveAt: ctx.now - idle.idleMs, idleMs: idle.idleMs };
  if (idle.kind === "watching") return { kind: "idle-watch", since: idle.since };
  if (idle.kind === "unknown" && ctx.idleSince !== null && ctx.idleSince !== undefined) return { kind: "idle-watch", since: ctx.idleSince };
  return null;
}

/**
 * (agent-org#860, a11ign#4957 cause 3) A NUDGED HOLDER THAT IS IDLE AGAIN. The chairman's rule is that a second idle period after the nudge files an incident, and the
 * only writer was a RELEASE carrying `nudgedAt`: a holder with a pull request is never released (#2999), a `Claimed-nothing:` claim is never released (#3407) and
 * a keyed row's release is withheld, so each read `nudged` for good and left no line. The run is counted from the later of its own first idle tick and the nudge's DELIVERY,
 * so a holder idle before the nudge reached it, or one the nudge never reached, is not "idle again" yet. `idleSince` is kept in the memory (`memoryOf`) and dropped the
 * tick the holder is not idle, so a holder that worked in between starts the period over. A declared wait (`idle.kind` `waiting`) never gets here, the overlay having
 * returned before the nudge is read, which is the "no declaration" half. NOT READ HERE, AND SAID: "no wake since the nudge" -- a later order to the holder is not
 * subtracted, so one wake after the nudge does not excuse the holder; the gate sends none while a nudge is outstanding.
 * @param held @param {IdleReading} idle @param {ClaimFacts} facts @param {Parameters<typeof claimReading>[1]} ctx @returns {Reading}
 */
function idleAgainReading(held: Reading & { kind: "nudged"; }, idle: IdleReading, facts: ClaimFacts, ctx: Parameters<typeof claimReading>[1]): Reading {
  if (idle.kind !== "watching" && idle.kind !== "stall") return held;
  const limit = idleLimitMs({ built: facts.nothing !== true, prs: withRedChecks(facts.ownPrs),
    ...(facts.declared !== undefined && facts.nothing !== true ? { declared: facts.declared } : {}) });
  const runStart = held.deliveredAt === null ? idle.since : Math.max(idle.since, held.deliveredAt);
  const again = held.deliveredAt !== null && ctx.now - runStart >= limit;
  return { ...held, idleSince: idle.since, ...(again ? { idleAgain: true as const } : {}) };
}

/**
 * (agent-org#743) A HOLDER'S OWN PULL REQUESTS, each with `failingChecks`: the names `red-pr.ts`'s `brokenChecks` finds on its rollup (the newest run of each name, a
 * `hold:`'s own two jobs left out). `idleClaimantReading`, `idleLimitMs` and `redOwnPrs` read that field and nothing of the rollup.
 * @param prs @returns {any[]}
 */
export function withRedChecks<T extends object>(prs: T[] | undefined): (T & { failingChecks: string[] })[] {
  return (prs ?? []).map((pr) => ({ ...pr, failingChecks: [...new Set(brokenChecks(pr as never).map((check) => check.name))] }));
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
 * @param facts @param {IdleReading} idle @param {Parameters<typeof claimReading>[1]} ctx @returns {Reading | null}
 */
function unansweredNudges(facts: ClaimFacts, idle: IdleReading, ctx: Parameters<typeof claimReading>[1]): Reading | null {
  const nudge = ctx.nudge as NonNullable<typeof ctx.nudge>;
  const opened = (facts.ownPrs ?? []).map((pr) => Date.parse(String((pr as { createdAt?: string }).createdAt ?? ""))).filter(Number.isFinite);
  const progress = latest([facts.claimedAt, facts.commit(), facts.push(), ctx.restartAt, ...opened]);
  if (progress !== null && nudge.nudgedAt <= progress) return null;
  const count = nudge.count ?? 1;
  const lastMoveAt = (latest([facts.claimedAt, facts.comment, facts.commit(), facts.push(), ctx.restartAt]) as number);
  const told = idleAgainReading({ kind: "nudged", nudgedAt: nudge.nudgedAt, deliveredAt: nudge.deliveredAt, lastMoveAt, ...(nudge.idle === true ? { idle: true } : {}),
    ...(count > 1 ? { count } : {}) }, idle, facts, ctx);
  if (told.kind !== "nudged" || told.idleAgain !== true || idle.kind !== "stall") return told;
  if (count >= MAX_UNANSWERED_NUDGES) {
    return { kind: "release", why: "stalled", lastMoveAt, idleMs: idle.idleMs, nudgedAt: nudge.nudgedAt, idle: true, count, idleSince: idle.since };
  }
  return { kind: "nudge", idle: true, lastMoveAt: ctx.now - idle.idleMs, idleMs: idle.idleMs, count: count + 1, unanswered: nudge.nudgedAt };
}

/**
 * The second reading of a REMEMBERED nudge, for a claim the clock called quiet-but-fine. The worktree is read HERE and only here: a row with no
 * nudge outstanding that is plainly moving costs no `git status` (`work-gate-claim-stalled.test.ts` pins it), and the overlay must not change that.
 * @param facts @param {Parameters<typeof claimReading>[1]} ctx @returns {Reading | null}
 */
function rememberedNudge(facts: ClaimFacts, ctx: Parameters<typeof claimReading>[1]): Reading | null {
  const lastMoveAt = (latest([facts.claimedAt, facts.comment, facts.commit(), facts.push(), ctx.restartAt, facts.file()]) as number);
  return secondReading(facts, ctx, lastMoveAt);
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
 * @returns
 */
function clockReading(facts: ClaimFacts, ctx: Parameters<typeof claimReading>[1]): Reading {
  const interval = ctx.intervalMs ?? STALL_INTERVAL_MS;
  if (facts.openPrs > 0) return goneWithOpenPrReading(facts, ctx) ?? { kind: "pr-owned" };
  const landed = mergedReading(facts);
  if (landed !== null) return landed;
  const gone = goneReading(facts, ctx);
  if (gone !== null) return gone;
  if (facts.blockedBy.length > 0) return blockedReading(facts);
  if (facts.waiting !== null) return waitReading(facts, facts.waiting);
  const cheap = (latest([facts.claimedAt, facts.comment, facts.commit(), facts.push(), ctx.restartAt]) as number);
  if (ctx.now - cheap < interval) return { kind: "moving", lastMoveAt: cheap };
  const lastMoveAt = (latest([cheap, facts.file()]) as number);
  if (ctx.now - lastMoveAt < interval) return { kind: "moving", lastMoveAt };
  const second = secondReading(facts, ctx, lastMoveAt);
  if (second !== null) return second;
  return { kind: "nudge", lastMoveAt, idleMs: ctx.now - lastMoveAt };
}

/** @param times @returns {number | null} */
function latest(times: (number | null)[]): number | null {
  const known = times.filter((t) => t !== null);
  return known.length === 0 ? null : Math.max(...(known as number[]));
}

/**
 * THE SECOND READING: a nudge nothing has moved since. A move after the nudge, or a restart after it, is not "nothing", and the answer is then `null`.
 * IT IS FAIR ONLY TO A HOLDER THAT WAS TOLD: the grace runs from the nudge's DELIVERY, and a nudge that never reached its holder (working, out of
 * allowance, gone) releases after `STALL_UNTOLD_RELEASE_MS` from the nudge instead -- the work is kept either way. A holder with an OPEN PULL
 * REQUEST is never released by THIS reading (#2999): the release closes a spare's workspace, and a pull request whose author was closed under it is an
 * ownerless one -- so it stays `nudged` here. It is nudged again and, after {@link MAX_UNANSWERED_NUDGES} that nothing answered, released, by
 * {@link unansweredNudges} (agent-org#743), which the overlay asks instead of this for such a holder.
 * @param facts @param {Parameters<typeof claimReading>[1]} ctx @param {number} lastMoveAt @returns {Reading | null}
 */
function secondReading(facts: ClaimFacts, ctx: Parameters<typeof claimReading>[1], lastMoveAt: number): Reading | null {
  if (ctx.nudge === null || ctx.nudge.nudgedAt <= lastMoveAt) return null;
  const interval = ctx.intervalMs ?? STALL_INTERVAL_MS;
  const { nudgedAt, deliveredAt } = ctx.nudge;
  const idle = ctx.nudge.idle === true;
  const told = deliveredAt !== null && ctx.now - deliveredAt >= interval;
  const isStalled = facts.openPrs === 0 && (told || (deliveredAt === null && ctx.now - nudgedAt >= STALL_UNTOLD_RELEASE_MS));
  if (isStalled) {
    return { kind: "release", why: "stalled", lastMoveAt, idleMs: ctx.now - lastMoveAt, nudgedAt, ...(idle ? { idle } : {}) };
  }
  return { kind: "nudged", nudgedAt, deliveredAt, lastMoveAt, ...(idle ? { idle } : {}) };
}

/**
 * (#3048) A claim whose holder is GONE, on a row with an OPEN pull request of its own: {@link goneReading}'s reading (a `vacating` one, or the
 * `gone` release once {@link GONE_CONFIRM_MS} has passed) with the open PRs NAMED on the release, or `null` for a holder that is still there.
 *
 * WHAT BECOMES OF THE ROW IS RULED, NOT ASSUMED (`product-manager`, 2026-10-02): it is HELD FOR `product-manager` and NOT returned to the pool.
 * The claim labels come off and the PR and the kept worktree stay, but `ready` is not restored and `answer:product-manager` is set (the
 * release order's `answer`, which `decline` turns into that label), so `product-manager` reads the PR and rules: adopt it (a fresh `worker-<row>`
 * onto the existing branch) or close it and re-promote. A fresh claimant from the pool would build the row from its brief BESIDE a PR that
 * already carries the work: the ownerless-duplicate shape #2031 holds for a branch with no PR, where B4's file-overlap refusal would be an
 * incidental brake and not the design. A MERGED pull request is not this reading's (it keeps `pr-owned`, so `mergedReading` is not pre-empted).
 * @param facts @param {Parameters<typeof claimReading>[1]} ctx @returns {Reading | null}
 */
function goneWithOpenPrReading(facts: ClaimFacts, ctx: Parameters<typeof claimReading>[1]): Reading | null {
  if (facts.mergedPr !== null) return null;
  const gone = goneReading(facts, ctx);
  if (gone === null || gone.kind !== "release") return gone;
  const own = facts.ownPrs ?? [];
  // `gh pr list` always returns the number; IdlePr only marks it optional. The keys ride beside the numbers (which stay numbers) and only when a pull request is in another repository, so a home-only release is today's.
  return { ...gone, openPrs: (own.map((pr) => pr.number) as number[]), ...(own.some((pr) => pr.repoKey) ? { openPrRepoKeys: own.map((pr) => pr.repoKey || undefined) } : {}) };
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
function treesRead(work: { trees?: string[]; }): string {
  return work.trees === undefined || work.trees.length === 0 ? "" : `, in ${work.trees.join(", ")}`;
}

/**
 * (#2747) A claim whose SESSION no longer exists in herdr's own listing -- not merely quiet, GONE: nobody is coming
 * back to finish it, nudged or not (#2623: workspace closed by hand, row left `session:worker-2623` with nothing
 * behind it, and nothing but the multi-hour stall clock would ever have caught it).
 *
 * `null` when nothing is learned this tick: herdr could not be asked (`ctx.agents` is `null`, NEVER read as gone from
 * silence), the session IS listed (definitive -- presence is positive evidence even in a listing that is otherwise
 * partial), or the listing is partial and nothing was seen before either (nothing to hold onto or advance).
 *
 * `vacating` is the interim, unreported state: first found absent from a COMPLETE listing, or still absent from one
 * on a later tick, but not yet {@link GONE_CONFIRM_MS} since the FIRST such tick. `ctx.goneSince` carries that first
 * tick forward (`nextStallState` writes it down, the same file the nudge memory lives in); a listing that is only
 * PARTIAL neither starts this clock nor resets it -- {@link listingIsComplete}'s own doc says why one complete
 * listing already needs a second to confirm a death, and this needs a wall-clock window of them for the same reason:
 * a session seen even once in the meantime is not gone, and any tick it is seen resets the whole thing (`claimReading`
 * never calls this when the session IS listed, so there is no reading here to carry a stale `since` forward).
 *
 * A holder whose workspace is listed but holds NO AGENT is read as absent too (#2863): herdr reports `unknown` for a pane
 * where no agent is detected, which is what a crashed claude leaves behind (`worker-2845`'s Bun segfault), and the label
 * survives it. Reading the label as presence offered the nudge every tick for hours to a session that could not receive
 * it, when this clock exists to release such a claim after ten minutes (#2534 closed the same defect for reviewers).
 * A holder listed WITH an agent is presence again, and resets the clock like any reappearance.
 *
 * @param facts @param {{ now: number, agents?: {label: string, status: string}[] | null, goneSince?: number | null }} ctx
 * @returns
 */
function goneReading(facts: ClaimFacts, ctx: { now: number; agents?: { label: string; status: string; }[] | null; goneSince?: number | null; }): Reading | null {
  const agents = ctx.agents ?? null;
  if (agents === null) return null;
  if (agents.some((a) => a.label === facts.session && !holdsNoAgent(a))) return null;
  const goneSince = ctx.goneSince ?? null;
  if (!listingIsComplete(agents)) return goneSince === null ? null : { kind: "vacating", since: goneSince };
  const since = goneSince ?? ctx.now;
  if (ctx.now - since >= GONE_CONFIRM_MS) {
    return { kind: "release", why: "gone", lastMoveAt: null, idleMs: null, nudgedAt: null, since };
  }
  return { kind: "vacating", since };
}

/**
 * herdr's word for a workspace with no agent detected in it (#2534, `wake.ts`'s `hasNoAgent`, which this leaf cannot import).
 */
function holdsNoAgent(agent: { status?: string; }) {
  return agent.status === "unknown";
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
 * @param facts @param {Parameters<typeof claimReading>[1]} ctx @returns {Reading}
 */
export function readClaim(facts: ClaimFacts, ctx: Parameters<typeof claimReading>[1]): Reading {
  try {
    return claimReading(facts, ctx);
  } catch (err) {
    if (err instanceof Unreadable) return { kind: "holding", why: err.message };
    throw err;
  }
}

/**
 * (#3407) THE READING OF ONE CLAIM, with the one thing no reading may do to a `Claimed-nothing:` claim taken off it: RELEASE it. A claim that names no
 * git object (a host act, a fleet or lab reading, a hand-claim) holds nothing the release's "holds nothing built" can be said of, because its work is not
 * a commit; the clock can only ask its holder, so a stalled one stays `nudged` (the nudge is sent once, and its memory kept) and every other release
 * is `holding`, EXPECTED and so silent -- a line said every tick about it is the defect this row removes. Releasing one is a ruling for `product-manager`.
 * @param facts @param {Parameters<typeof overlayReading>[1]} ctx @returns {Reading}
 */
export function claimReading(facts: ClaimFacts, ctx: Parameters<typeof overlayReading>[1]): Reading {
  const reading = overlayReading(facts, ctx);
  if (facts.nothing !== true || reading.kind !== "release") return reading;
  if (reading.why === "stalled" && reading.nudgedAt !== null) {
    return { kind: "nudged", nudgedAt: reading.nudgedAt, deliveredAt: ctx.nudge?.deliveredAt ?? null, lastMoveAt: (reading.lastMoveAt as number),
      ...(reading.idle ? { idle: true } : {}) };
  }
  return { kind: "holding", expected: true, why: `a claim that names no branch or worktree is never released (${reading.why})` };
}

/**
 * A JSON object kept in a file beside the wake ledger, or `{}`. A missing file is EMPTY and an unparseable one is empty too:
 * every file this reads is a MEMORY (the nudge, the kept worktree, the last restart acted on) whose loss costs one repeat of
 * something, and a memory that could stop the tick would be worse than none.
 * @param path @param {typeof readFileSync} [read] @returns {Record<string, any>}
 */
export function readJsonObject(path: string, read: typeof readFileSync = readFileSync): Record<string, any> {
  try {
    const parsed = JSON.parse(String(read(path, "utf8")));
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}
