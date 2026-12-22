/**
 * Split out of `src/work-gate/pr-orders/pr-gate-readings.ts` so every part stays within 500 lines (max-lines burndown, module 18 declarations).,Moved: CAUSE_OF_STALL, STALL_REASON, UnarmedFacts, acceptanceGateOf, approvedAtHead, baseMovedSentence, conflictOrder, ejectedSentence, greenUnarmedOrders, headAuthorOf, mergeConflictOrders, ownedReviewBlockedOrder, redOnlyBySupersededRun, redOnlyFromAHold, refusedPrompt, reviewGateOf, settleOutsideArm, unarmedCountText. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { newestPerName } from "../../newest-check-run.ts";
import { reviewerSeat, subjectMention, subjectRef } from "../../review-attribution.ts";
import { NO_VERDICT } from "../../merge-guard/checks-rule.ts";
import { isHeldRed } from "../../red-pr.ts";
import { REPO } from "../../project-identity.ts";
import { HOME_SETTINGS } from "../../project-config.ts";
import { decisionSwitchesPath } from "../../decision-provider.ts";
import { outsideArmPass, type OutsideArmPr, type OutsideArmResult } from "../../auto-arm-sweep.ts";
import type { OrgSideVerdict } from "../../acceptance-commands.ts";
import { SESSION_PREFIX } from "../../project-vocabulary.ts";
import { sessionOf } from "../vocabulary.ts";
import {
  checksSettledGreen, blockingChecks, conclusionOf, stillRunning,
} from "../../ticket-mode/reviewer-gate/verdict-orders.ts";

/**
 * #2209: ONE ORDER PER CONFLICTED PULL REQUEST, ADDRESSED TO ITS AUTHOR -- and never to `product-manager`
 * when the pull request names one.
 *
 * THE FIX FOR THIS BLIND SPOT IS NOT AN EXCLUSION. Removing a `DIRTY` pull request from
 * `shouldBeMerging` and reporting it nowhere is strictly worse than the state the row found, where
 * `pr-green-unarmed` at least reached somebody, wrongly. A conflict is CODE WORK -- a rebase, with
 * judgment about which side of each hunk wins -- so it belongs to the session on the PR's `session:`
 * label, exactly as `failingChecksOrder` and `notConvincedOrder` route theirs. With no label it falls back
 * to `product-manager`, the queue's first reader, who can find out whose it is.
 *
 * PER PULL REQUEST AND NOT ONE ORDER FOR THE SET, unlike `greenUnarmedOrders`: a credential outage strands
 * every open PR at once and one order shows the shape, but a conflict is one author's one branch, and a set
 * order would wake somebody about work that is not theirs. The `causeKey` carries the head, so a push that
 * did not clear the conflict is a new question and a push that did leaves the set.
 *
 * `arm-pr.ts` IS NOT OFFERED and the prompt says so: `auto-arm-sweep.ts` records that `gh pr merge
 * --auto` "exits non-zero for a merged PR, an unmergeable one and a network fault alike", so the remedy
 * `pr-green-unarmed` hands over cannot succeed on this state.
 *
 * @param conflicted from `conflictedPrs`
 */
export function mergeConflictOrders(conflicted: any[]): {
    session: string; cause: string; subject: string; discriminator: string;
    prompt: string; causeKey: string;
}[] {
  return conflicted.map((pr) => {
    const owner = sessionOf(pr);
    return conflictOrder(pr, {
      session: owner ?? "product-manager",
      standing: "is green on every required check and NOT held",
      ownership: owner ? "It carries your session label, so the rebase is yours." : "It names no session, so find whose it is.",
    });
  });
}

/**
 * One `pr-merge-conflict` order. THE WORDS THAT DIFFER BETWEEN THE TWO CALLERS ARE ARGUMENTS and the rest is one
 * text, so the rebase advice and the `arm-pr.ts` warning cannot drift between the green-only order and the
 * total one (#2968).
 *
 * @param pr the conflicting pull request
 * @param says the words that differ between the two callers
 * @param says.session the session the order is addressed to
 * @param says.standing what the pull request IS besides conflicting
 * @param says.ownership whose the rebase is
 */
export function conflictOrder(pr: any, { session, standing, ownership }: { session: string; standing: string; ownership: string; }) {
  const head8 = String(pr.headRefOid ?? "").slice(0, 8) || "no-head";
  const ref = `pr-${subjectRef(pr.repoKey, pr.number)}`;
  return {
    session,
    cause: "pr-merge-conflict",
    subject: ref,
    discriminator: head8,
    prompt: `${subjectMention(pr)} at \`${head8}\` ${standing}, and it `
      + "CONFLICTS with `main`: GitHub reports it cannot merge as it stands, whatever its review "
      + "decision or arming.\n"
      + `${ownership} `
      + "Merge or rebase `main` into the branch, resolve the conflicts, re-run the gate and push.\n"
      + "DO NOT ARM IT: `gh pr merge --auto` exits non-zero for an unmergeable pull request, so "
      + "`arm-pr.ts` cannot succeed here. Until this is resolved it is also holding every Ready row "
      + "that shares a file with it (B4) -- #2203 held six.",
    causeKey: `${session}/pr-merge-conflict/${ref}/${head8}`,
  };
}

/** The nine answers of `stallReasonOf`. Only `PROGRESSING` and `HELD_ON_PURPOSE` produce no order. */
export const STALL_REASON = Object.freeze({
  PROGRESSING: "progressing",
  HUNG_CHECK: "hung-check",
  RED: "red",
  CONFLICTED: "conflicted",
  AWAITING_REVIEW: "awaiting-review",
  AWAITING_AUTHOR_DRAFT: "awaiting-author-draft",
  EJECTED: "ejected",
  UNARMED: "unarmed",
  HELD_ON_PURPOSE: "held-on-purpose",
});

/**
 * The cause a stalled pull request's order is filed under. NO NEW CAUSE, on purpose: a cause is declared in
 * `cause-declaration.ts` and pinned by name in several guards, so a `pr-stalled` cause is a separate change. Each
 * reason is filed under the cause that already owns that state, and wiring one into `decide` means checking that
 * cause's liveness reader (`wake.ts`) still agrees the order is live.
 */
export const CAUSE_OF_STALL = Object.freeze({
  [STALL_REASON.RED]: "pr-checks-failing",
  [STALL_REASON.EJECTED]: "pr-checks-failing", // #3019: a red build, one the queue found rather than the PR's own run
  [STALL_REASON.HUNG_CHECK]: "pr-checks-failing", // #3120: a build that has not finished is the owner's to cancel or fix, as a red one is
  [STALL_REASON.CONFLICTED]: "pr-merge-conflict",
  [STALL_REASON.AWAITING_REVIEW]: "pr-review-blocked",
  [STALL_REASON.AWAITING_AUTHOR_DRAFT]: "draft-awaiting-verdict",
  [STALL_REASON.UNARMED]: "pr-green-unarmed",
});

/**
 * a11ign#5528, agent-org#1538: THE ACT THAT CLEARS A RED PULL REQUEST, when every failing blocking check names one. `review` is a reviewer's
 * verdict; `human` is a person's act, which the gate does not order a reviewer for (`fileReviewGatedHuman` asks the chairman instead).
 *
 * THE MARKER IS READ FOR THE HEAD IT WAS READ AT (`checkMarkersHead`): a head that moved since is unmarked until its own checks are read, so a
 * review of the old head never clears the new one. A failing check with no marker, or a red set with any unmarked member, is `null`, and that
 * pull request is red exactly as before (`failingChecksOrder`). A superseded-run red is `null` for the same reason it is not red there.
 *
 * @returns `review`, `human`, or `null` for "not review-gated"
 */
export function reviewGateOf(pr: any, required: string[] | null = null): "review" | "human" | null {
  const onHead = newestPerName(pr?.statusCheckRollup ?? []);
  const blocking = blockingChecks(onHead, required);
  if (checksSettledGreen(blocking) !== false || redOnlyBySupersededRun(blocking, onHead)) return null;
  const markers = pr?.checkMarkersHead === pr?.headRefOid ? (pr?.checkMarkers ?? {}) : {};
  const failing = blocking.filter((c) => checksSettledGreen([c]) === false);
  const acts: (string | undefined)[] = failing.map((c) => markers[String(c?.name ?? "")]);
  if (acts.length === 0 || acts.some((act) => act === undefined)) return null;
  return acts.includes("human") ? "human" : "review";
}

/**
 * PURE. Is every red among these blocking checks a CANCELLED one, while something else on the head still runs?
 *
 * #1916, #1007's shape a second time. `checks-rule.ts` ruled in #1007 that a cancelled run is NO VERDICT -- the
 * replacement is already going -- and this file kept its own copy of the predicate without that ruling. Measured
 * on #1914 at `63b11ecc` and #1924 at `c0864658`, 2026-09-22: two `ci` runs fired on one head a second apart,
 * `cancel-in-progress` killed the first, and the required `gate` existed ONLY in the cancelled run while the live
 * run's `ts / run` was still going. `newestPerName` had nothing newer to choose, so the gate sent
 * `pr-checks-failing` to an author whose PR went `CLEAN` minutes later.
 *
 * ONLY WHILE SOMETHING ELSE STILL RUNS. A cancelled check that is genuinely the last word held #1605 BLOCKED;
 * with nothing in flight on the head it is still settled red and still reaches its author, never silence.
 * `NO_VERDICT` is IMPORTED: the rollup spells it in upper case, the REST read in lower (#1100), and the concept is one ruling either way.
 *
 * @param blocking the blocking checks, narrowed @param head every check on the head, narrowed
 */
export function redOnlyBySupersededRun(blocking: any[], head: any[]) {
  const red = blocking.filter((c) => checksSettledGreen([c]) === false);
  return red.length > 0 && red.every((c) => conclusionOf(c) === NO_VERDICT.toUpperCase()) && head.some(stillRunning);
}

/**
 * #3019: THE WORDS OF AN `ejected` ORDER. It says what the queue did, names the run and the subtests it failed, and says
 * in words that re-arming without a push fails the same way -- because the order it replaces told `product-manager` to
 * do exactly that. A run or a subtest list the read could not get is SAID to be unread, never left out and never guessed.
 */
export function ejectedSentence(ejection: { removedAt?: string | null; runId?: number | null; failingTests?: string[] | null; } | undefined) {
  const run = ejection?.runId ? `run ${ejection.runId}` : "its `merge_group` run (the run id could NOT be read)";
  const tests = ejection?.failingTests?.length
    ? ` Failing subtests: ${ejection.failingTests.join("; ")}.` : " The failing subtests could NOT be read from the log.";
  return `it was ARMED (auto-arm worked) and the merge queue then EJECTED it${ejection?.removedAt ? ` at ${ejection.removedAt}` : ""} with `
    + `reason \`failed_checks\`: the \`merge_group\` run of \`gate\` was red -- ${run}.${tests} It was green on its own head, so the `
    + "red is the queue's merge with `main`, not your last push. RE-ARMING IT WITHOUT A PUSH WILL FAIL THE SAME WAY, and a failing entry "
    + "makes the entries behind it rebuild: fix what that run names, push, and auto-arm re-enters it.";
}

/**
 * agent-org#488: WHAT THE GATE KNOWS OF THE QUEUE WHEN IT SENDS `pr-green-unarmed`, which is the fork the order's own reasoning turns on.
 * `numbers` are the pull requests still unarmed; `of` is how many CANDIDATES (green, unheld, not conflicting) the tick had and `armed` how many of them
 * the API says ARE armed; `tried` are the ones the gate ran the arming command on and which it could not arm, each with why. A bare list is "the gate
 * did not look": today's order, unchanged.
 */
export type UnarmedFacts = { numbers: number[]; of?: number; armed?: number; tried?: { number: number; why: string; }[];
  /** agent-org#1502: the ones the gate did NOT try to arm because the org-side acceptance verdict is not a pass at their head, each with why. A subset of `numbers`. */
  withheld?: { number: number; why: string; }[]; };

/**
 * agent-org#1502 (ADR 0045 cut c, plan a11ign#928 section 6 decision 1): THE ORG-SIDE ACCEPTANCE VERDICT GATES ARMING.
 *
 * Of the pull requests the gate would arm, the ones the org runs acceptance for (`gateOf` answers non-null: same-repository `agent/*` branches by a
 * declared identity, and nothing else) are armable ONLY on a verdict that is `pass` AT THE HEAD THE PULL REQUEST IS NOW AT. A `fail`, a `not-run`, a
 * verdict for another head and a pull request that was not read are all WITHHELD, with why: an unread verdict is not a pass, which is the rule
 * `armDecision` applies to unreadable labels. A pull request `gateOf` answers null for is returned armable and untouched, because the org has not
 * said anything about it and this gate only ever REFUSES what the org ran; whether an outside pull request is armed is ADR 0045 D4's, by hand.
 *
 * PURE: `gateOf` is what runs (or fetches a cached) verdict, and is called once per pull request that is in `unarmed`.
 *
 * @returns `armable` and `withheld` partition `unarmed`, each in the order given
 */
export function acceptanceGateOf(unarmed: number[], { prOf, gateOf }: {
  prOf: (number: number) => { headRefOid?: unknown; } | null | undefined; gateOf: (pr: any) => OrgSideVerdict | null;
}): { armable: number[]; withheld: { number: number; why: string; }[]; } {
  const armable: number[] = [];
  const withheld: { number: number; why: string; }[] = [];
  for (const number of unarmed) {
    const pr = prOf(number);
    if (pr === null || pr === undefined) {
      withheld.push({ number, why: "the pull request was not in the list the gate read, so whether the org runs its acceptance is unknown" });
      continue;
    }
    const verdict = gateOf(pr);
    if (verdict === null) armable.push(number);
    else if (verdict.kind === "pass" && verdict.head !== null && verdict.head === pr.headRefOid) armable.push(number);
    else if (verdict.kind === "pass") withheld.push({ number, why: `its acceptance passed at ${String(verdict.head).slice(0, 8)}, not at the head it is at now` });
    else {
      const failing = verdict.lines.find((line) => /REFUSED|FAIL|MISSING|exit/i.test(line));
      withheld.push({ number, why: `${verdict.why}${failing === undefined ? "" : `: ${failing.slice(0, 200)}`}` });
    }
  }
  return { armable, withheld };
}

/**
 * ONE ORDER NAMING EVERY GREEN, UNHELD, UNARMED PULL REQUEST -- #1969, and the report that did not exist.
 *
 * WHAT IT IS FOR. `queue-stalled.ts` names every ARMED, green PR that cannot merge. Nothing named a
 * green, unheld, UNARMED one, and that is the exact state a refused arming credential produces: measured
 * 2026-09-22, #1958 and #1949 were approved, convinced, green on every job and `MERGEABLE` for 28
 * minutes with nothing in the repository able to arm either, because BOTH things that arm -- `arm` and
 * `sweep` -- read the one refused credential. They were found because a session was woken about an
 * unrelated red check and read the log.
 *
 * THE WATCHER MUST NOT SHARE THE CREDENTIAL IT WATCHES, which is `ceo`'s first constraint and the reason
 * this lands here rather than in `auto-arm.yml`. `stalled` is the standing proof of the failure: it ran
 * green throughout the outage, on the same six runs, because it asks a question the dead credential was
 * not needed for. This gate runs on the agent host under the host's own `gh` identity -- measured
 * 2026-09-23 as `a11ign-ai-workers`, while the arming PAT belongs to `DanBeckDev` (user ID 46429371, the
 * account the outage named) -- so a pool that kills arming leaves this reader alive. It never reads
 * `A11IGN_BOT_TOKEN`; that secret exists only inside Actions.
 *
 * DATA AND NOT A RED CHECK, which is `ceo`'s second constraint. A repo-wide fact charged to whichever
 * PR's event fired is #1970's defect one file over; here it is an order with a named audience.
 *
 * ONE ORDER FOR THE SET, NOT ONE PER PULL REQUEST, and this is the case where `rowOrders`'s lesson
 * inverts. A credential outage strands EVERY open PR at once, so per-PR orders would wake every session
 * in the org to hand-arm one pull request each, and none of them would see the shape. The set is also
 * what makes the cause self-clearing: keyed on the SET (`fleetBatchOrders`'s rule), it fires when the
 * membership changes and stays quiet while it does not -- a count would collide two different pairs.
 *
 * `product-manager` BECAUSE THE ROUTING RULE SAYS SO: first reader for "the queue and process ... merge
 * close-outs". Arming by hand under another account's token is `auto-arm.yml`'s own documented exception
 * for a PR auto-arm never armed, and it is a queue act rather than the author's code work.
 *
 * agent-org#488: THE GATE ARMS WHAT IT CAN BEFORE THIS IS CALLED (`settleUnarmedPrs`), so this names the pull requests it did not arm: every candidate
 * unarmed (the outage's signature, which is a manager's fork), or ones the arming command refused. `UnarmedFacts` carries the count and why; a bare list
 * is the order as it was.
 *
 * @param facts `null` when the queue read was refused -- no order, never a false all-clear
 * @param [scope] the repository these pull requests are in; the primary project's when omitted
 * @param scope.key the repository's key, for the order's subject refs
 * @param scope.repo the repository, for the hand-arm command
 */
export function greenUnarmedOrders(facts: number[] | UnarmedFacts | null, scope: { key: string; repo: string; } = { key: "", repo: REPO }): {
    session: string; cause: string; subject: string; discriminator: string;
    prompt: string; causeKey: string;
}[] {
  const { numbers: unarmed, of, armed, tried = [], withheld = [] }: UnarmedFacts = Array.isArray(facts) ? { numbers: facts } : facts ?? { numbers: [] };
  if (unarmed.length === 0) return [];
  const refs = unarmed.map((n) => subjectRef(scope.key, n));
  const key = refs.join(".");
  return [{
    session: "product-manager",
    cause: "pr-green-unarmed",
    subject: "pr-green-unarmed",
    discriminator: key,
    prompt: `${unarmed.length} pull request(s) are green on every required check, NOT held, and NOTHING `
      + `HAS ARMED THEM: ${unarmed.map((n) => subjectMention({ repoKey: scope.key, number: n })).join(", ")}.\n`
      + unarmedCountText(unarmed.length, of, armed, tried, scope.key, withheld)
      + "This is the state a refused arming credential produces, and it is invisible everywhere else: "
      + "`queue-stalled.ts` names armed PRs that cannot merge, and a green unarmed one is the mirror "
      + "nothing reported until #1969. It is read here with the HOST's identity, never the arming PAT, "
      + "so this order survives the outage it reports.\n"
      + "FIRST ASK WHETHER THE CREDENTIAL IS REFUSING, because one PR unarmed and all of them unarmed "
      + "want different acts: read the newest `arm` job log in `auto-arm.yml` -- since #1969 it prints a "
      + "`SCOPE` line saying whether the refusal is about that one PR or repository-wide, and names the "
      + "minute the pool returns.\n"
      + "REPOSITORY-WIDE: nothing will arm anything until that minute. Arm these by hand with "
      + "`node packages/agent-org/src/arm-pr.ts --pr=<n> --repo=" + scope.repo + "` under an identity whose "
      + "pool is alive -- the workflow's own documented exception for a PR auto-arm never armed -- and "
      + "say on #1969 that it recurred, with the window.\n"
      + "ONE PR ONLY: it is likelier that PR never got an arming event (opened while conflicting, or "
      + "reopened). Arming it is the same command.\n"
      + `IF A PR HERE SHOULD NOT MERGE, the answer is a \`hold:\` label or a \`${SESSION_PREFIX}\` label on the PR `
      + "itself -- both are read by the same predicate this order used, so it leaves this set at once. A "
      + "PR you merely skip stays in the set and this order returns unchanged.",
    causeKey: `product-manager/pr-green-unarmed/${key}`,
  }];
}

/** The paragraph that carries the gate's count into the order; empty for a bare list, which is the order as it was. */
function unarmedCountText(unarmed: number, of: number | undefined, armed: number | undefined, tried: { number: number; why: string; }[], key: string,
  withheld: { number: number; why: string; }[] = []): string {
  const held = withheld.length === 0 ? "" : `ACCEPTANCE HOLDS ${withheld.map((t) => `${subjectMention({ repoKey: key, number: t.number })}: ${t.why}`).join("; ")}. `
    + "THESE ARE NOT UNARMED BY AN OUTAGE and are NOT to be armed by hand: the org's own check refused them, and arming by hand merges past it. "
    + "The remedy is the pull request's own (fix the Acceptance or the code and push; the verdict is read again at the new head).\n";
  if (of === undefined || armed === undefined) return held;
  const outage = armed === 0;
  return `THE GATE'S COUNT: ${unarmed} of ${of} candidate(s) are unarmed and ${armed} are armed. `
    + (outage
      ? "NO candidate is armed, which is the signature of a refusing arming credential and not of one missed event"
        + (tried.length > 0 ? ". " : ", so the gate armed nothing: that fork is yours. ")
      : "At least one candidate IS armed, so the credential works and the gate armed what it could. ")
    + (tried.length > 0
      ? `It RAN THE ARMING COMMAND on ${tried.map((t) => subjectMention({ repoKey: key, number: t.number })).join(", ")} and it did not arm: `
        + `${tried.map((t) => `${subjectMention({ repoKey: key, number: t.number })}: ${t.why}`).join("; ")}.\n`
      : "\n") + held;
}

/**
 * agent-org#1573: THE HOST GATE'S HALF OF THE OUTSIDE HOME OF ARMING -- the PR event and the approval, behind `outside.arm` in the project's `decisions.json` (shipped OFF).
 *
 * The project's `arm` job arms a pull request on the event that opens, readies or pushes it, and `arm-approved` readies and arms a draft an approving review has reached. The gate sees both
 * as STATE on its next tick (two minutes): an open, unarmed, unheld, non-fork pull request against `main`, or the same draft with `reviewDecision == APPROVED`. `settleUnarmedPrs` is not
 * that: it arms only a GREEN candidate and only when another candidate is armed, so a pull request whose checks are still running (the job armed it at once) waits for them, and an
 * approved draft is nobody's. This is the pass `outsideArmVerdict` describes, over the list the tick already holds, and it asks the API once for the armed state.
 *
 * IDEMPOTENT BY STATE: a pull request the project's job armed first reads armed here, and the pass writes nothing for it. Off, absent, or unreadable: no read and no write at all.
 *
 * @param openPrs the tick's open list (`gh pr list` objects)
 * @param seams the repository, the command and log seams, and the switch
 * @param seams.scope the repository these pull requests are in
 * @param seams.run the command seam, run in the project's shell
 * @param seams.log the log seam, one line at a time
 * @param seams.switchesPath the project's `decisions.json` the `outside.arm` switch is read from
 * @param seams.on the `outside.arm` switch, when the caller states one
 */
export function settleOutsideArm(openPrs: any[], { scope, run, log, switchesPath = decisionSwitchesPath(HOME_SETTINGS), on }: {
  scope: string; run: (args: string[]) => string; log: (line: string) => void; switchesPath?: string; on?: boolean;
}): OutsideArmResult {
  const prs: OutsideArmPr[] = openPrs.map((pr) => ({ number: pr.number, isDraft: pr.isDraft, baseRefName: pr.baseRefName, isCrossRepository: pr.isCrossRepository, reviewDecision: pr.reviewDecision, labels: pr.labels }));
  return outsideArmPass({ repo: scope, switchesPath, prs, run, log: (line) => log(`${line}\n`), ...(on === undefined ? {} : { on }) });
}

/** The pull request `pr`'s head oid and its author's login, each empty or undefined when the pull request does not say them. `pr` is the open pull request. */
export function headAuthorOf(pr: any): { head: string; author: string | undefined } {
  return { head: String(pr?.headRefOid ?? ""), author: pr?.author?.login };
}

/**
 * One labelled pull request's order, to the session on its label. PER PULL REQUEST, where the set order is one
 * for the set: this is one author's one branch, and a set order would wake them about work that is not theirs.
 */
export function ownedReviewBlockedOrder(blocked: { number: number; repoKey?: string; code: string; session?: string | null; head?: string; refusedAt?: string | null; patchUnchanged?: boolean | null; }) {
  const session = String(blocked.session);
  return {
    session,
    cause: "pr-review-blocked",
    subject: `pr-${subjectRef(blocked.repoKey, blocked.number)}`,
    discriminator: blocked.code,
    prompt: refusedPrompt(blocked),
    causeKey: `${session}/pr-review-blocked/pr-${subjectRef(blocked.repoKey, blocked.number)}/${blocked.code}`,
  };
}

/**
 * THE FIRST FACT IS THE COMPARISON, and it decides what the rest means (#2084: #2049 sat seven hours on a
 * refusal posted at a head the author had already fixed). Three readings, and the third is not the first:
 * the refusal is at the current head, at an OLDER head, or the payload named no commit at all.
 */
function refusedPrompt(refused: {
        number: number; repo?: string; repoKey?: string; head?: string; refusedAt?: string | null; patchUnchanged?: boolean | null;
        refusalLifted?: boolean;
    }) {
  const head = refused.head ?? "";
  const short = (oid: string) => oid.slice(0, 8);
  let fact;
  if (!refused.refusedAt || !head) {
    fact = "The payload names no commit for the refusing review, or no head: read it with "
      + `\`gh api repos/${refused.repo ?? REPO}/pulls/${refused.number}/reviews\` and compare its \`commit_id\` against \`headRefOid\` `
      + "before doing anything.";
  } else if (refused.refusedAt === head) {
    fact = `The refusal was posted AT the current head \`${short(head)}\`: it is live and the rework is yours.`;
  } else if (refused.refusalLifted === true) {
    // a11ign#3199: A VERDICT IS VALID FOR A PATCH ON A BASE. The refusal was posted while a check failed, and none fails at this head, so what it
    // refused was not in the patch (a11ign#3154: a defect on `main`). There is no rework to do and nobody to do it: a fresh look is the only thing that lifts it.
    fact = `The refusal was posted at \`${short(refused.refusedAt)}\` while a check was failing, and the head is now \`${short(head)}\` with none failing: `
      + "what it refused was not in this patch, so there is no rework to do. Only a newer review lifts it, so "
      + `ask \`${reviewerSeat(refused)}\` for a fresh look at the head (\`pnpm run prompt:session ${reviewerSeat(refused)} "${subjectMention(refused)} ..."\`; `
      + "a QUEUED exit 2 is delivery, do not retry).";
  } else if (refused.patchUnchanged === true) {
    // #3045: A HEAD WITH THE SAME PATCH IS THE SAME WORK. The refusal stands at it exactly as at the head it was posted at, so there is no
    // new work for `reviewer-<n>` to look at and nothing to ask for: the rework is the author's.
    fact = `The refusal was posted at \`${short(refused.refusedAt)}\` and the head is now \`${short(head)}\`, but the PATCH is unchanged since: `
      + "what the review refused is still what this pull request does, so the refusal stands at the same work, the rework is yours, "
      + `and a re-ask of \`${reviewerSeat(refused)}\` is not owed. Only a changed patch earns a fresh look.`;
  } else {
    fact = `The refusal was posted at \`${short(refused.refusedAt)}\` and the head is now \`${short(head)}\`: `
      + "you pushed after it, and the refusal STILL STANDS. A push does not clear it; only a newer review "
      + `does, so ask \`${reviewerSeat(refused)}\` for a fresh look at the head (\`pnpm run prompt:session `
      + `${reviewerSeat(refused)} "${subjectMention(refused)} ..."\`; a QUEUED exit 2 is delivery, do not retry).`;
  }
  const ownership = refused.refusalLifted === true && refused.refusedAt !== head
    ? "It carries your session label, so asking is yours."
    : "It carries your session label, so the rework is yours. Read what the review names and fix that. "
      + "If you believe the refusal is wrong, that is an escalation to `product-manager`, not a call you make here.";
  return `${subjectMention(refused)} is green on every required check and NOT held, and a reviewer's `
    + "`CHANGES_REQUESTED` is holding it.\n"
    + `${fact}\n${ownership}`;
}

/**
 * PURE. Is this pull request red ONLY because somebody holds it? A HOLD IS AN ANSWER (#2400), and it was read as an unanswered question.
 * #2376 carried `hold:product-manager` on purpose; the hold made `deliberateRefusals` red and `gate` with it, and the order asking
 * `product-manager` to fix the cause went to the very session that had placed the hold 35 times, each answered "nothing to fix".
 * `MAX_DELIVERIES` then labelled the PR `needs:chairman`, and clearing the label did not hold: the order was still emitted, so the count
 * stayed at the cap and the breaker re-added it (`escalateStuck` reads only what `deliver` sees, so an order never emitted can never
 * escalate -- which is why the fix is here and not in `wake.ts`).
 *
 * WHO PLACED THE HOLD DOES NOT MATTER (#2993). #2400's clause 1 ("a hold by anyone else is not an answer from the session being asked") was
 * written for a hold the ADDRESSEE placed. For a hold the addressee is the SUBJECT of it was wrong: the order asks "fix your build", nothing in
 * the build is broken, and #2990's owner was asked five times at one head, each answered "no fix needed". So the question is `red-pr.ts`'s
 * `isHeldRed`, the decider `org-health` already asks (#2956): at least one red check, every one of them the hold's own two jobs, and the PR
 * carries ANY `hold:*`. THE EXEMPTION ENDS WITH EITHER KEY: remove the hold or let a third job go red (a real `ts / run` failure under a
 * foreign hold still reaches its owner) and the order is emitted again, and the run of deliveries it earned while suppressed starts from
 * nothing (`endedRuns` writes `RESET` for the key that stopped being emitted).
 *
 * WHAT IT CANNOT SEE: `deliberateRefusals` also carries #549's `Closes` comparison, and a rollup names the JOB, not the step. A held PR whose
 * body ALSO declares the wrong `Closes` is red for two reasons and silent about one of them until the hold is released, when the refusal
 * reappears with nothing else red.
 */
export function redOnlyFromAHold(pr: any) {
  return isHeldRed(pr);
}

/**
 * The one sentence of fact. Three unknowns stay UNKNOWN rather than collapsing to "has not moved": absence
 * of a start time or of a tip is not evidence that `main` stood still.
 */
export function baseMovedSentence(startedAt: string | null, baseTip: { sha: string; date: string; } | null) {
  if (startedAt === null) {
    return "The failing check carried no start time, so whether `main` has moved since it ran is UNKNOWN.";
  }
  if (baseTip === null) {
    return `The failing run started at ${startedAt}. Whether \`main\` has moved since was NOT READ this tick, `
      + "so it is UNKNOWN, not \"no\".";
  }
  const tip = `\`main\`'s tip \`${baseTip.sha.slice(0, 8)}\` is dated ${baseTip.date}`;
  return Date.parse(baseTip.date) > Date.parse(startedAt)
    ? `The failing run started at ${startedAt}; \`main\` has MOVED since (${tip}, after that start), so the `
      + "run may have tested a `main` that no longer exists."
    : `The failing run started at ${startedAt}; \`main\` has NOT moved since (${tip}, no later than that start).`;
}

/**
 * Whether a review APPROVED this pull request at the head a verdict may sit at: `true`, `false`, or `null`
 * when the payload never carried `reviews` -- unread, which is NOT "no review" (`readPrs`'s rule, #1286: a
 * missing field never becomes an order). `reviewDecision` IS NOT READ HERE, deliberately (reviewer-2 on #2388):
 * it is PULL-REQUEST-WIDE, and `main` keeps an approval posted at an older head, so it can say APPROVED while
 * nothing approves THIS one -- `reviewStateOf` documents that it is no statement about the head. Reading it
 * as an answer would silence the order for exactly a stale approval, so the answer comes from the reviews'
 * own commit oids. (`pr-review-blocked` keeps reading the field; the two ask different questions.)
 *
 * ANY head with the same patch counts, not only the current one: an approval at an earlier head is the same
 * work as the head after an update-branch or a rebase, exactly as `verdictAmong` treats a verdict (#3045).
 */
export function approvedAtHead(pr: any, heads: string[]): boolean | null {
  if (!Array.isArray(pr.reviews)) return null;
  return pr.reviews.some((r: any) =>
    r?.state === "APPROVED" && heads.includes(String(r?.commit?.oid ?? "")));
}
