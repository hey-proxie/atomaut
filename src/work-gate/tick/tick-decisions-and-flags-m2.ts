/**
 * Split out of `src/work-gate/tick/tick-decisions-and-flags.ts` so every part stays within 500 lines (max-lines burndown, module 15 declarations).,Moved: decide, drainWithheldOrders, greenUnarmedOrdersOf, labJobRecordsOrSay, outsideSessionPrFlagOn, ownerlessAskFlagOn, prOwnerRoutingFlagOn, repositoryNote, reviewBlockedAfterRouting, routedOrdersOf, routingReads, rowOfferOrders, rowReviewSkillFlagOn, sameHeadRefailFlagOn, unclaimedClearedOrdersOf. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { todayIso } from "../../waiting-condition.ts";
import { subjectRef } from "../../review-attribution.ts";
import { machineryFlagOn, type CanaryState } from "../../org-health/fleet-build-readings.ts";
import { REPO } from "../../project-identity.ts";
import { START_CAUSES } from "../../cause-declaration.ts";
import { readTrunkRed, trunkRedOrders } from "../../trunk-red.ts";
import {
  greenUnarmedOrders, type UnarmedFacts, reviewBlockedOrders, stalledPrOrders,
  STALL_REASONS_WITHOUT_A_CAUSE, ROW_REVIEW_SKILL_FLAG, PR_OWNER_ROUTING_FLAG,
  SAME_HEAD_REFAIL_FLAG,
} from "../pr-orders/pr-gate-readings.ts";
import {
  perPullRequestOrders, OWNERLESS_ASK_FLAG, ownerlessAsks, ownerlessUnarmedOrders,
  withholdOutsideFollowUps, routeDeadOwnerRefusals, reviewOnlyRefs,
} from "../pr-orders.ts";
import { SESSION_PR_OUTSIDE_FLAG, sessionPrVerdictWakes } from "../outside-session-pr.ts";
import { labJobFinishedOrders, readLabJobRecords } from "../lab-job-orders.ts";
import { rowCallCountOrders } from "../row-call-count-orders.ts";
import { stallOrdersOrNone } from "../claim-stall-tick.ts";
import { primaryStaleOrders } from "../causes/org-health-host-drift.ts";
import { readReenqueueState } from "../causes/pr-ejected.ts";
import { reviewBlocked } from "../causes/pr-reviews.ts";
import {
  pipelineCodeownerReviewMissing, pipelineCodeownerReviewOrders,
} from "../causes/pr-reviews-codeowner-orders.ts";
import { branchesToReplace } from "../reads.ts";
import { declaredIdentities, type DeclaredIdentities } from "../../review-trust.ts";
import { claimedRowAmendedOrders } from "../causes/rows-amended.ts";
import {
  answerGivenOrders, answerGivenOrdersOrNone, answerOrders, bareAnswerLabelOrders,
  bareAnswerOrdersOrNone,
} from "../causes/rows-answers.ts";
import { blockedReferentOrders } from "../causes/rows-answers-blocked.ts";
import {
  agedBacklogOrders, chairmanOrders, emptyShelfOrder, laneBacklogOrders,
} from "../causes/rows-backlog.ts";
import { unclaimedBlockerClearedOrders } from "../causes/rows-blocker-cleared.ts";
import { chairmanAnsweredOrders } from "../causes/rows-chairman.ts";
import {
  closesUnresolvedOrders, incompleteRowOrders, partitionUnclaimed, rowBranchOrders,
  unclaimableRowOrders,
} from "../causes/rows-claims.ts";
import { epicOrders, finishedEpicOrders } from "../causes/rows-epics.ts";
import { fleetBatchOrders } from "../causes/rows-fleet-batch.ts";
import { type BoardFacts, rowOffBoardOrders } from "../causes/rows-off-board.ts";
import {
  type OfferHierarchy, chairmanRowsOf, hierarchyOrders, offeredByShare, productRegionsOf,
  rowOrders,
} from "../causes/rows-offer.ts";
import { blockerClearedOrders, hostDriftOrders } from "../../work-gate.ts";
import { REVIEWER_STATE_DIR, type Scope, ownerOf } from "../vocabulary.ts";
import { recheckFlagOn } from "./tick-decisions-and-flags-m1.ts";

/**
 * The lab jobs that ended for a row (#2729), or `null` when the directory exists and cannot be read -- SAID on stderr, and
 * emitting nothing, since "could not look" is not "nothing ended". A local disk read: it adds nothing to `GH_READS`.
 */
export function labJobRecordsOrSay(read: typeof readLabJobRecords = readLabJobRecords) {
  try {
    return read({ skipped: (file) => process.stderr.write(`SKIPPED lab job record ${file}: unreadable or not schema 1\n`) });
  } catch (err) {
    process.stderr.write(`COULD NOT READ lab job records: ${String((err as any)?.message ?? err).split("\n")[0]}\n`);
    return null;
  }
}

/**
 * PURE. The orders the state implies.
 *
 * Every order carries a `causeKey` derivable from GitHub state alone, so re-running this gate produces a
 * BYTE-IDENTICAL order and the waker's ledger can deduplicate it. That is what lets the gate be stateless
 * and run as often as it likes.
 *
 * THE PROMPT CARRIES THE ANSWER, NOT THE QUESTION. "Draft #N at `abc12345` has green checks and no verdict
 * at that head" rather than "check whether there is work" -- a woken turn that has to survey the queue is
 * a tick with extra steps, which is the cost this file exists to remove.
 *
 *
 *        `engineerStarts` and `projectDeclaration` (#3820) are the last engineer starts and the declaration that says which rows are product; the engineer pool is
 *        offered product rows only while fewer than 6 of the last 10 starts were one (`offeredByShare`). OMITTED MEANS NOT ASKED: the offer is unrestricted.
 *        `offerHierarchy` (#4524) is `readChairmanPriority`'s verified rows and the declared milestone ranking: the order rows are offered in, the chairman's exempt
 *        from the product-share floor and from B4 against a holder that is not itself a chairman row. OMITTED MEANS NOT ASKED: `priority` first, then the lowest row number.
 *        `claimStalls` is `claimStallTick`'s orders (#2470): a nudge to a holder whose claim has not moved, or a release
 *        `wake.ts` performs. OMITTED MEANS NONE.
 *        `required` is the checks that can block a merge (`requiredCheckNames`), or `null` for
 *        "could not be read", which counts EVERY check as before this existed.
 *        `epics` are the open `epic` rows with their `subIssuesSummary` (`epicRowsOf`, out of the all-open list), `[]` when
 *        that list was refused. `epicOrders` still fires only on an empty shelf; `finishedEpicOrders` fires whatever is Ready (#4042).
 *        `promotableRows` are the backlog rows carrying no unpickable label; `chairmanBlocked` are
 *        the rows waiting on the chairman, oldest first. `[]` for either when refused or empty.
 *        `prFiles` is `comparablePrFiles(prs)` -- the open PRs B4 may be asked about. It DEFAULTS TO
 *        `[]`, which means "no overlap is knowable", so every row is offered: the same behaviour as
 *        before B4 shelving existed, and the reason a caller that cannot read files is never worse off.
 *        `claimedComments` is `readClaimedRowComments()` -- the comments on the claimed rows only. It
 *        DEFAULTS TO `[]`, which is "not asked or refused": the comment marker is not evaluated and the
 *        body/`blockedBy` markers still are, so a caller that cannot make that read is never worse off
 *        than before this cause existed and never invents a constraint it did not see.
 *        `rowBranches` is `readRowBranches()` -- every branch on `origin` whose name ends `-<digits>`.
 *        OMITTED AND `null` MEAN THE SAME THING -- "not asked or refused": no row is shelved for it and
 *        no order is emitted, so a caller that cannot reach `origin` behaves exactly as it did before
 *        #2031. It carries no `= null` default deliberately: a default parameter is a branch `complexity`
 *        counts, and `decide` sits exactly on its limit of 15. Both readers below already treat a missing
 *        listing and a `null` one identically (`Array.isArray`, `?? []`), so the default would buy
 *        nothing but the sixteenth branch.
 *        Spending no API pool is the POINT rather than a saving -- see `readRowBranches`.
 *        `hostDrift` is `readHostDrift()` -- `host-units.ts --json`'s findings, or `null`. OMITTED
 *        AND `null` MEAN THE SAME THING, "not asked or refused": no order is emitted, so a caller
 *        that cannot reach the host behaves exactly as it did before #2174. It carries no `= null`
 *        default for `rowBranches`'s reason -- a default parameter is a branch `complexity` counts,
 *        and `decide` sits exactly on its limit of 15.
 *        It spends NO API pool: see `readHostDrift`.
 *        `primaryDrift` is `readPrimaryDriftNow()` (#2781): where the primary stands against `origin/main`, or `null` for
 *        "not asked". OMITTED AND `null` MEAN THE SAME, and it carries no default for the same `complexity` reason.
 *        `trunkRed` is `readTrunkRed()` -- the facts about a red `main`, or `null` when it is green or the
 *        read was refused. OMITTED AND `null` MEAN THE SAME THING and it carries no `= null` default, for
 *        `rowBranches`'s reason: `decide` sits exactly on its limit of 15.
 *        `branchPrs` is `readBranchPrsOfUnclaimed()` (#3892): the pull requests on those branches, so a row whose branches were all closed unmerged is
 *        offered rather than shelved. OMITTED AND `null` MEAN THE SAME, "not asked or refused": the row stays shelved. No `= null` default, for `rowBranches`'s reason.
 *        `baseTip` is `readBaseTip()` -- `main`'s tip commit, read only on a red tick (#2117). It carries no
 *        `= null` default for `rowBranches`'s reason, and OMITTED AND `null` MEAN THE SAME THING: the
 *        `pr-checks-failing` prompt says whether `main` moved is UNKNOWN. IT CHANGES ONLY THOSE WORDS.
 *        `unarmed` is `readUnarmed(shouldBeMerging(prs, required))` -- the green, unheld pull requests
 *        the API says nothing has armed, or (agent-org#488) `UnarmedFacts` from `settleUnarmedPrs`: the ones the gate did not arm, with the count it held. It DEFAULTS TO `null`, which is "not asked or refused" and
 *        emits no order: a caller that cannot make that read must never produce a false all-clear, and
 *        must never produce a false alarm either.
 *        `offBoard` is `readRowsOffBoard()` -- every open row's Project 1 membership, or `null` (#2075). OMITTED AND `null` MEAN
 *        THE SAME THING, "not asked or refused": no order is emitted. It carries no `= null` default for `rowBranches`'s
 *        reason: `decide` sits exactly on its limit of 15.
 *        `callCountSignals` is `rowCallCountSignals(openRows, turns, claimedComments)` (#2691, windowed
 *        per row's own claim record since #2710) -- split candidates past the threshold on calls made
 *        while holding their row. OMITTED MEANS NONE, and `rowCallCountOrders` carries its own `= []`
 *        default rather than this signature carrying one, for `rowBranches`'s reason.
 *        `labJobs` is `labJobRecordsOrSay()` (#2729) -- the lab jobs that ended for a row, or `null` for a read that was
 *        refused. OMITTED AND `null` MEAN THE SAME THING and it carries no `= []` default for `rowBranches`'s reason.
 *        `bareAnswerLabels` is `bareAnswerLabelOrders(...)` (#2711) -- already-built orders, because
 *        building them means a per-row timeline call `decide` itself must not make. OMITTED MEANS NONE,
 *        and it carries no `= []` default for `rowBranches`'s reason: `decide` sits exactly on its limit
 *        of 15, and `bareAnswerOrdersOrNone` carries the `?? []` instead.
 *        `answerGiven` is `answerGivenOrders(...)` (#3632), built outside for `bareAnswerLabels`'s reason and absent-safe the same way (`answerGivenOrdersOrNone`).
 *        `claimRefusals` is `claimRefusalStreaksNow(offerable)` (#2845) -- each offered row's consecutive-refusal streak. OMITTED MEANS
 *        NOT ASKED, so no `ready-row-unclaimable` order, and `unclaimableRowOrders` carries the absence handling for `rowBranches`'s reason.
 *        `nowMs` is the clock `chairmanOrders` windows on (#2989); omitted is `Date.now()`, so only a test passes it.
 *        `recheck` is `RECHECK_FLAG`'s reading (agent-org#1187): OMITTED READS THE FLAG (`recheckFlagOn`), and a test or a replay passes it so the answer does not depend on the host's state directory.
 *        It carries no `= ...` default for `rowBranches`'s reason.
 *        `rowReviewSkill` is `ROW_REVIEW_SKILL_FLAG`'s reading (agent-org#1268), read the same way (`rowReviewSkillFlagOn`): OMITTED READS THE FLAG, and a test passes it.
 *        `prOwnerRouting` is `PR_OWNER_ROUTING_FLAG`'s reading (agent-org#1325), read the same way (`prOwnerRoutingFlagOn`): OMITTED READS THE FLAG, and a test passes it.
 *        `outsideSessionPr` is `SESSION_PR_OUTSIDE_FLAG`'s reading (agent-org#1667), read the same way (`outsideSessionPrFlagOn`): OMITTED READS THE FLAG, and a test passes it.
 *        `sameHeadRefail` is `SAME_HEAD_REFAIL_FLAG`'s reading (agent-org#1185), read the same way (`sameHeadRefailFlagOn`).
 *        `claimFacts` is the claim-stall tick's reading of every claimed row (#3451) -- what `blockerClearedOrders` drops an order on. OMITTED MEANS NOT ASKED, so no drop;
 *        `null` is a tick that read no claim. It carries no `= undefined` default for `rowBranches`'s reason.
 */
export function decide({ prs, readyRows, promotableRows = [], chairmanBlocked = [], prFiles = [],
  drain = false, required = null, epics = [], answerOwed = [], openRows = [], unarmed = null,
  claimedComments = [], rowBranches, branchPrs, hostDrift, primaryDrift, closings, claimFacts, trunkRed, baseTip, claimStalls, offBoard, key, repo, callCountSignals, bareAnswerLabels, labJobs, claimRefusals, nowMs, recheck, rowReviewSkill, prOwnerRouting, ownerlessAsk, outsideSessionPr, sameHeadRefail, answerGiven, engineerStarts, projectDeclaration, shareLog, shareMemory, offerHierarchy, waitFacts, identities, primaryPaced = false }: {
        prs: any[]; readyRows: any[]; promotableRows?: any[]; chairmanBlocked?: any[]; nowMs?: number; recheck?: boolean; rowReviewSkill?: boolean; prOwnerRouting?: boolean; ownerlessAsk?: boolean; outsideSessionPr?: boolean; sameHeadRefail?: boolean;
        /** agent-org#1401: the primary's tracker lanes were skipped by pacing this tick (`work-gate.ts`), so the open rows are not a read the shelf can be stocked from. */
        primaryPaced?: boolean;
        prFiles?: { number: number; files: string[]; changedFiles: number; }[];
        drain?: boolean; required?: string[] | null; epics?: any[]; answerOwed?: any[];
        key?: string; repo?: string; openRows?: any[]; unarmed?: number[] | UnarmedFacts | null;
        claimedComments?: { number?: number; comments?: { body?: string; id?: string; }[]; }[];
        rowBranches?: { branch: string; head: string; row: number; }[] | null;
        branchPrs?: { branch: string; number: number; state: string; }[] | null;
        hostDrift?: { unit: string; problem: string; detail: string; }[] | null;
        primaryDrift?: import("../../update-primary.ts").PrimaryDrift | null;
        closings?: Map<number, number> | null; claimFacts?: import("../claim-stall-tick.ts").ClaimFactsOfTick | null; trunkRed?: ReturnType<typeof readTrunkRed>;
        baseTip?: { sha: string; date: string; } | null;
        claimStalls?: import("../../claim-stall.ts").StallOrder[]; offBoard?: BoardFacts[] | null;
        callCountSignals?: { row: number; session: string; calls: number; }[];
        bareAnswerLabels?: ReturnType<typeof bareAnswerLabelOrders>; answerGiven?: ReturnType<typeof answerGivenOrders>;
        labJobs?: NonNullable<ReturnType<typeof import("../lab-job-orders.ts").recordOf>>[] | null;
        claimRefusals?: Record<string, { reason: string; ticks: number; }>;
        engineerStarts?: { at: number; kind: string; }[]; projectDeclaration?: Parameters<typeof productRegionsOf>[0]; shareLog?: (line: string) => void; shareMemory?: { stateDir: string; now?: number; };
        offerHierarchy?: OfferHierarchy;
        waitFacts?: import("../../wait-condition.ts").WaitFacts | null; // #1075: the facts a ready row's body `Waiting-for:` is read against
        identities?: DeclaredIdentities; // #1311: who the org declares. OMITTED READS THE HOST (`declaredIdentities()`); a test passes its own so it does not depend on the machine
    }): {
    session: string; cause: string; subject: string; discriminator: string;
    prompt: string; causeKey: string;
}[] {
  const { ownerRouting, wakes, asks } = routingReads({ prs, required, nowMs, identities, prOwnerRouting, ownerlessAsk, outsideSessionPr });
  // FIRST, BEFORE EVERY OTHER CAUSE (#2356): a red `main` outranks even `answer-owed` -- see `trunkRedOrders`.
  // `answer-owed` says another session is ALREADY STOPPED waiting on them, which outranks any standing question.
  const orders = [...trunkRedOrders(trunkRed), ...primaryStaleOrders(primaryDrift), ...answerOrders(answerOwed)]; // #2781: a stale primary next, every order below is given from its code
  // SECOND, AND AHEAD OF `blocker-cleared` DELIBERATELY (#2110). Both address a session that already
  // holds a row, so both outrank every cause that offers new work -- but between the two, a constraint
  // the holder has not read is worse than a row they have not resumed. `blocker-cleared` says work can
  // START again and loses nothing by waiting a tick; an unread constraint means work already in progress
  // is being done against a rule nobody applied, and every minute of it is a minute that may have to be
  // thrown away. #2099's ruling arrived 6 minutes after the build was finished.
  orders.push(...claimedRowAmendedOrders(openRows, claimedComments));
  // SECOND, AND FOR THE SAME REASON ONE LEVEL IN (#2027). A session holding a row whose last blocker just
  // closed is not waiting on a decision -- it is stopped on work it can resume this minute, with whatever
  // is queued behind that row stopped with it. Ahead of every cause that offers NEW work: a row already
  // claimed and now runnable beats a row nobody has picked up.
  orders.push(...blockerClearedOrders(openRows, todayIso(), Date.now(), { openPrs: prs, closings, claimFacts })); // #2741 backoff; #3451 the drops
  // #2470/#2711/#2729: A CLAIM THAT DOES NOT MOVE, A BARE `answer:` LABEL ON IT, OR A LAB JOB IT DISPATCHED THAT HAS ENDED -- all address the row's own holder, so all outrank every cause offering NEW work.
  orders.push(...stallOrdersOrNone(claimStalls), ...bareAnswerOrdersOrNone(bareAnswerLabels), ...answerGivenOrdersOrNone(answerGiven), ...labJobFinishedOrders(openRows, labJobs, Date.now()));

  orders.push(...perPullRequestOrders(prs, required, baseTip, { nowMs, recheck: recheckFlagOn({ asked: recheck }), rowReviewSkill: rowReviewSkillFlagOn({ asked: rowReviewSkill }), sameHeadRefail: sameHeadRefailFlagOn({ asked: sameHeadRefail }), identities }), ...closesUnresolvedOrders(prs)); // #2823 beside them; #3092 the checkless
  // #2031: AHEAD OF THE OFFER, AND IT IS THE SAME READING THAT WITHHELD IT. `partitionUnclaimed` shelves
  // the row on `rowBranches` and this emits the cause that names the branch -- one condition, one read,
  // said once as a withholding and once as a question. Ahead of `rowOrders` for the ordering reason the
  // causes above use: work that already EXISTS outranks work nobody has started.
  const { offerable, blocked, yielding } = partitionUnclaimed(readyRows, prFiles, { rowBranches, branchPrs, openRows, chairmanRows: chairmanRowsOf(offerHierarchy), waitFacts });
  orders.push(...rowBranchOrders(readyRows, rowBranches, prs, branchPrs), ...incompleteRowOrders(readyRows)); // #2791, #3010, #3892
  orders.push(...rowOfferOrders({ offerable, offerHierarchy, engineerStarts, projectDeclaration, shareLog, shareMemory, primaryPaced, rowBranches, branchPrs, claimRefusals })); // #2845: the offer, and its refusal
  orders.push(...hierarchyOrders(offerHierarchy, { yielding, openRows, prs })); // #4524: what the hierarchy says to the chairman's reader and to the holders it was offered over

  // #2139: AHEAD OF BOTH BACKLOG SURVEYS AND BEHIND EVERY OFFER, because it is neither. It names ONE row
  // and the exact set that cleared, which outranks `ready-queue-empty` and `lane-backlog-unpromoted`
  // asking somebody to go and LOOK at a backlog -- and it is deliberately not gated on the shelf being
  // empty, which is what kept both of those silent while six rows sat runnable for up to 16h09m behind a
  // four-row Ready queue. It sits behind `rowOrders` for the ordering the causes above use: a row already
  // on the shelf can be claimed this minute, while this one still needs promoting first.
  // #2286: `closings` LETS IT BACK OFF. Absent, it asks at the unstaged key on every TTL, as before.
  // #1129: `primaryDrift.originSha` IS THE `origin/main` HEAD THIS TICK READ; the class guards `promote` on a `Head:` line, so without it the class always holds.
  orders.push(...unclaimedClearedOrdersOf({ openRows, closings, primaryDrift }));

  // The backlog is counted the same way, or the order would report rows the pool equally cannot take.
  // `ownerOf`, not `laneOwnerOf`: routed rows reach `decide` now, and the POOL's count must be exactly
  // what it was -- an engineer offered a `fleet-gated` row would be queueing for a worker box.
  const poolPromotable = promotableRows.filter((r) => ownerOf(r) === null);
  const shelf = emptyShelfOrder({ offerable, blocked, promotable: poolPromotable.length, key });
  if (shelf) orders.push(shelf);

  orders.push(...laneBacklogOrders(promotableRows, readyRows), ...agedBacklogOrders(promotableRows)); // #2848: the same stock, aged

  // AFTER the lane orders and BEFORE the chairman's: an unfiled epic is a supply problem, which only
  // matters once the queue and the lanes have nothing left to offer.
  orders.push(...epicOrders(epics, readyRows));
  // AFTER the unfiled epics. An epic with NO children is work nobody has filed at all; one whose children
  // are all closed may only need closing. The more likely supply of real work goes first.
  orders.push(...finishedEpicOrders(epics)); // whatever is Ready (#4042): the board is read when the queue is NOT dry
  orders.push(...blockedReferentOrders(openRows, readyRows), ...rowCallCountOrders(callCountSignals)); // #2691 beside it: also a JUDGMENT over a row already claimed
  // THE BATCH THAT USED TO BE A 01:00 TIMER. Placed here rather than first: a named row to fix
  // outranks a standing sweep, and `orchestrator` gets one order per tick either way.
  orders.push(...fleetBatchOrders(openRows));

  // #1969: AFTER the per-PR and per-row causes and BEFORE the chairman's. A green unarmed PR is finished
  // work that cannot land -- more urgent than a supply question, less urgent than a named red build,
  // and never withheld by a drain: a window stops the org TAKING ON work, not finishing what is in flight.
  orders.push(...greenUnarmedOrdersOf({ unarmed, key, repo }));

  // #2084: BESIDE `pr-green-unarmed` AND FOR ITS REASON, ONE SURFACE OVER. Both name finished work that
  // cannot land; that one is about the ARMING not having happened and this one about GitHub refusing to
  // complete it. Same population (`mergeCandidates`), same audience, same placement -- more urgent than a
  // supply question, less urgent than a named red build, and never withheld by a drain, because a drain
  // stops the org TAKING ON work rather than finishing what is in flight.
  orders.push(...reviewBlockedAfterRouting({ prs, required, identities, ownerRouting }));
  // #2209: a conflicting PR is in no other cause's population, so it is told to its author here; a drain keeps it.
  // #2968: FED BY THE TOTAL CLASSIFIER, NOT BY "GREEN AND UNHELD": #2950, a conflicted draft, sat 7.5 h unheard.
  orders.push(...stalledPrOrders(prs, { required, reasons: STALL_REASONS_WITHOUT_A_CAUSE, nowMs }));
  orders.push(...pipelineCodeownerReviewOrders(pipelineCodeownerReviewMissing(prs, prFiles))); // #1959: beside the two above

  // #2174: AFTER the per-PR and per-row causes and BEFORE the chairman's, for `pr-green-unarmed`'s
  // reason applied to the machine rather than to a pull request. A stale host is finished work that has
  // not taken effect -- more urgent than a supply question, less urgent than a named red build. It is
  // deliberately NOT withheld by a drain: see `START_CAUSES`.
  orders.push(...hostDriftOrders(hostDrift), ...rowOffBoardOrders(offBoard)); // #2075: beside it; see `rowOffBoardOrders`

  orders.push(...chairmanOrders(chairmanBlocked, nowMs), ...chairmanAnsweredOrders(chairmanBlocked)); // #3390: beside it, and a row the reminder names may be named here too

  // DRAIN WITHHOLDS, IT DOES NOT STOP. Filtering here rather than at each producer keeps the partition
  // in ONE place -- `START_CAUSES` is the whole statement of what "new work" means, and a cause added
  // without classifying it is caught by `work-gate.test.ts` rather than silently surviving a window.
  // #1325: LAST, over EVERY cause, because the PR causes come from six producers. With the flag on, an outside or chairman-authored pull request keeps its review.
  // #1370: the rejected review on a dead owner's pull request goes to a fresh worker, after the withholding (which never touches a worker's pull request).
  const routed = routedOrdersOf({ orders, ownerRouting, prs, identities, asks, wakes });
  // agent-org#1671: AFTER the drain filter. An approved pull request out of the queue is the ask itself, and nothing about it is withheld.
  return [...drainWithheldOrders({ routed, drain }), ...ownerlessUnarmedOrders(asks)];
}

/**
 * The routing flag readings the asks are made with, read ONCE each: `PR_OWNER_ROUTING_FLAG` (#1325), and
 * behind it -- agent-org#1667 -- `SESSION_PR_OUTSIDE_FLAG`'s wakes, and agent-org#1648, #1671 --
 * `OWNERLESS_ASK_FLAG`'s asks, each read with the routing it is withheld by. OFF keeps the empty set and
 * the empty map, so nothing is kept that was withheld.
 *
 * @param seams the pull requests, required checks, clock and declared identities the asks are made from
 * @param seams.prs the open pull requests
 * @param seams.required the checks that can block a merge
 * @param seams.nowMs the clock the asks are windowed on
 * @param seams.identities who the org declares, when the caller already has them
 * @param seams.prOwnerRouting `PR_OWNER_ROUTING_FLAG`'s reading, when a caller already has one
 * @param seams.ownerlessAsk `OWNERLESS_ASK_FLAG`'s reading, when a caller already has one
 * @param seams.outsideSessionPr `SESSION_PR_OUTSIDE_FLAG`'s reading, when a caller already has one
 * @returns `ownerRouting` for the review-blocked set and the last step, with `wakes` and `asks` for the orders
 */
function routingReads({ prs, required, nowMs, identities, prOwnerRouting, ownerlessAsk, outsideSessionPr }: {
  prs: any[]; required: string[] | null; nowMs?: number; identities?: DeclaredIdentities;
  prOwnerRouting?: boolean; ownerlessAsk?: boolean; outsideSessionPr?: boolean;
}): { ownerRouting: boolean; wakes: Set<string>; asks: ReturnType<typeof ownerlessAsks>; } {
  const ownerRouting = prOwnerRoutingFlagOn({ asked: prOwnerRouting });
  const wakes = ownerRouting && outsideSessionPrFlagOn({ asked: outsideSessionPr }) ? sessionPrVerdictWakes(prs, identities ?? declaredIdentities()) : new Set<string>();
  const asks = ownerRouting && ownerlessAskFlagOn({ asked: ownerlessAsk }) ? ownerlessAsks(prs, required, nowMs, identities ?? declaredIdentities()) : new Map();
  return { ownerRouting, wakes, asks };
}

/**
 * agent-org#1648: `OWNERLESS_ASK_FLAG` (`prs.ownerlessAsk`), read where the orders are decided, as `prOwnerRoutingFlagOn` is. Absent, unreadable or malformed is OFF: a chairman's red pull request is withheld as it was.
 * @param [asked] the reading a caller already has; a test passes it so the answer does not move with the host's state directory
 * @param [asked.asked] the flag's reading itself, when the caller already has one
 * @param [read] the flag's state, as `prOwnerRoutingFlagOn` reads it
 */
export function ownerlessAskFlagOn({ asked }: { asked?: boolean; } = {}, read: () => CanaryState = () => readReenqueueState(REVIEWER_STATE_DIR, () => undefined)): boolean {
  return asked ?? machineryFlagOn(read(), OWNERLESS_ASK_FLAG);
}

/**
 * agent-org#1325: `PR_OWNER_ROUTING_FLAG` (`prs.ownerRouting`), READ WHERE THE ORDERS ARE DECIDED, for `recheckFlagOn`'s reason. Absent, unreadable or malformed is OFF: every order as it was.
 * @param [asked] the reading a caller already has; a test passes it so the answer does not move with the host's state directory
 * @param [asked.asked] the flag's reading itself, when the caller already has one
 * @param [read] the flag's state, as `recheckFlagOn` reads it
 */
export function prOwnerRoutingFlagOn({ asked }: { asked?: boolean; } = {}, read: () => CanaryState = () => readReenqueueState(REVIEWER_STATE_DIR, () => undefined)): boolean {
  return asked ?? machineryFlagOn(read(), PR_OWNER_ROUTING_FLAG);
}

/**
 * The offer and its refusal: the product-share-filtered rows the pool is offered, and the rows whose
 * consecutive refusals make them unclaimable (#2845).
 *
 * @param seams the offerable rows and every reading the offer and its refusal are made from
 * @param seams.offerable the rows `partitionUnclaimed` left to offer
 * @param seams.offerHierarchy the chairman's verified rows and milestone ranking, when read
 * @param seams.engineerStarts the last engineer starts, when read
 * @param seams.projectDeclaration the declaration that says which rows are product, when read
 * @param seams.shareLog where a share line is said, when a caller named one
 * @param seams.shareMemory the share memory's state directory, when a caller named one
 * @param seams.shareMemory.stateDir the share memory's state directory
 * @param seams.shareMemory.now the share memory's clock, when it has one
 * @param seams.primaryPaced whether the primary's tracker lanes were skipped by pacing this tick
 * @param seams.rowBranches every branch on `origin` whose name ends `-<digits>`, or null
 * @param seams.branchPrs the pull requests on those branches, or null
 * @param seams.claimRefusals each offered row's consecutive-refusal streak, when read
 * @returns the offer orders and the unclaimable-row orders
 */
function rowOfferOrders({ offerable, offerHierarchy, engineerStarts, projectDeclaration, shareLog, shareMemory, primaryPaced, rowBranches, branchPrs, claimRefusals }: {
  offerable: any[]; offerHierarchy?: OfferHierarchy; engineerStarts?: { at: number; kind: string; }[];
  projectDeclaration?: Parameters<typeof productRegionsOf>[0]; shareLog?: (line: string) => void;
  shareMemory?: { stateDir: string; now?: number; }; primaryPaced: boolean;
  rowBranches?: { branch: string; head: string; row: number; }[] | null; branchPrs?: { branch: string; number: number; state: string; }[] | null;
  claimRefusals?: Record<string, { reason: string; ticks: number; }>;
}): ReturnType<typeof decide> {
  return [...rowOrders(offeredByShare(offerable, { starts: engineerStarts, declaration: projectDeclaration, shareLog, shareMemory, chairmanRows: chairmanRowsOf(offerHierarchy), emergencyRows: offerHierarchy?.emergencyRows, paced: primaryPaced }), branchesToReplace(rowBranches, branchPrs), offerHierarchy), ...unclaimableRowOrders(offerable, claimRefusals)];
}

/**
 * The `unclaimed-blocker-cleared` orders (#2139): the clearings of rows nobody holds, backing off on
 * `closings` (#2286) and guarded on the `origin/main` head this tick read (#1129).
 *
 * @param seams the open rows and the two readings the backoff and the guard are made from
 * @param seams.openRows every open row's Project 1 membership source, or the all-open list
 * @param seams.closings when each blocker closed, or null for "not asked or refused"
 * @param seams.primaryDrift where the primary stands against `origin/main`, or null for "not asked"
 * @returns the orders
 */
function unclaimedClearedOrdersOf({ openRows, closings, primaryDrift }: { openRows: any[]; closings?: Map<number, number> | null; primaryDrift?: import("../../update-primary.ts").PrimaryDrift | null; }): ReturnType<typeof decide> {
  return unclaimedBlockerClearedOrders(openRows, undefined, { closings, head: primaryDrift?.originSha ?? null });
}

/**
 * The `pr-green-unarmed` orders (#1969): the green, unheld pull requests the API says nothing has armed.
 *
 * @param seams the unarmed facts and the scope they are read for
 * @param seams.unarmed the green, unheld pull requests, or the facts `settleUnarmedPrs` returned
 * @param seams.key the cause key's scope, when a caller has one
 * @param seams.repo the repository the pull requests belong to, when a caller has one
 * @returns the orders
 */
function greenUnarmedOrdersOf({ unarmed, key, repo }: { unarmed: number[] | UnarmedFacts | null; key?: string; repo?: string; }): ReturnType<typeof decide> {
  return greenUnarmedOrders(unarmed, { key: key ?? "", repo: repo ?? REPO });
}

/**
 * The review-blocked orders with the routing the flag asks apply (#1325): with the flag on, an outside or
 * chairman pull request leaves the set BEFORE its one order is built (see `reviewOnlyRefs`); off, nothing
 * is read.
 *
 * @param seams the pull requests, required checks, declared identities and routing reading
 * @param seams.prs the open pull requests
 * @param seams.required the checks that can block a merge
 * @param seams.identities who the org declares, when the caller already has them
 * @param seams.ownerRouting `PR_OWNER_ROUTING_FLAG`'s reading, from `routingReads`
 * @returns the orders
 */
function reviewBlockedAfterRouting({ prs, required, identities, ownerRouting }: { prs: any[]; required: string[] | null; identities?: DeclaredIdentities; ownerRouting: boolean; }): ReturnType<typeof decide> {
  const reviewOnly = ownerRouting ? reviewOnlyRefs(prs, identities ?? declaredIdentities()) : null;
  return reviewBlockedOrders(reviewBlocked(prs, required).filter((b: any) => reviewOnly === null || !reviewOnly.has(subjectRef(b.repoKey, b.number))));
}

/**
 * The withholding and routing over EVERY cause, last (#1325, #1370): with the flag on, an outside or
 * chairman-authored pull request keeps its review, and the rejected review on a dead owner's pull request
 * goes to a fresh worker, after the withholding (which never touches a worker's pull request).
 *
 * @param seams the orders so far and the readings the withholding and routing are made from
 * @param seams.orders every order decided so far
 * @param seams.ownerRouting `PR_OWNER_ROUTING_FLAG`'s reading, from `routingReads`
 * @param seams.prs the open pull requests
 * @param seams.identities who the org declares, when the caller already has them
 * @param seams.asks the ownerless asks, from `routingReads`
 * @param seams.wakes the outside-session verdict wakes, from `routingReads`
 * @returns the routed orders
 */
function routedOrdersOf({ orders, ownerRouting, prs, identities, asks, wakes }: { orders: ReturnType<typeof decide>; ownerRouting: boolean; prs: any[]; identities?: DeclaredIdentities; asks: ReturnType<typeof ownerlessAsks>; wakes: Set<string>; }): ReturnType<typeof decide> {
  return ownerRouting ? routeDeadOwnerRefusals(withholdOutsideFollowUps(orders, prs, identities ?? declaredIdentities(), asks, wakes), prs) : orders;
}

/**
 * The drain withholding: a window stops the org TAKING ON work (`START_CAUSES` is the whole statement of
 * what that means), not finishing what is in flight, so the withheld orders are dropped HERE and at no
 * producer.
 *
 * @param seams the routed orders and whether the org is draining
 * @param seams.routed the orders after the routing
 * @param seams.drain whether the org is draining
 * @returns the orders that survive a drain, or all of them when it is not
 */
function drainWithheldOrders({ routed, drain }: { routed: ReturnType<typeof decide>; drain: boolean; }): ReturnType<typeof decide> {
  return drain ? routed.filter((o) => !START_CAUSES.includes(o.cause)) : routed;
}

/**
 * agent-org#1667: `SESSION_PR_OUTSIDE_FLAG` (`reviews.outsideSessionPr`), read where the orders are decided, as `ownerlessAskFlagOn` is. Absent, unreadable or malformed is OFF: a session's same-repository pull request is withheld as it was.
 * @param [asked] the reading a caller already has; a test passes it so the answer does not move with the host's state directory
 * @param [asked.asked] the flag's reading itself, when the caller already has one
 * @param [read] the flag's state, as `ownerlessAskFlagOn` reads it
 */
export function outsideSessionPrFlagOn({ asked }: { asked?: boolean; } = {}, read: () => CanaryState = () => readReenqueueState(REVIEWER_STATE_DIR, () => undefined)): boolean {
  return asked ?? machineryFlagOn(read(), SESSION_PR_OUTSIDE_FLAG);
}

/**
 * agent-org#1268: `ROW_REVIEW_SKILL_FLAG` (`review.rowReviewSkill`), READ WHERE THE ORDERS ARE DECIDED, for `recheckFlagOn`'s reason: `decide` ends every scope's tick, so one read covers
 * the primary and the other scopes. Absent, unreadable or malformed is OFF, which is the reviewer's order as it was.
 * @param [asked] the reading a caller already has; a test or a replay passes it so the answer does not move with the host's state directory
 * @param [asked.asked] the flag's reading itself, when the caller already has one
 * @param [read] the flag's state, as `recheckFlagOn` reads it
 */
export function rowReviewSkillFlagOn({ asked }: { asked?: boolean; } = {}, read: () => CanaryState = () => readReenqueueState(REVIEWER_STATE_DIR, () => undefined)): boolean {
  return asked ?? machineryFlagOn(read(), ROW_REVIEW_SKILL_FLAG);
}

/**
 * agent-org#1185: `SAME_HEAD_REFAIL_FLAG` (`checks.sameHeadRefail`), READ WHERE THE ORDERS ARE DECIDED, for `recheckFlagOn`'s reason. Absent, unreadable or malformed is OFF, which
 * is the key a red head has always had.
 * @param [asked] the reading a caller already has; a test or a replay passes it so the answer does not move with the host's state directory
 * @param [asked.asked] the flag's reading itself, when the caller already has one
 * @param [read] the flag's state, as `recheckFlagOn` reads it
 */
export function sameHeadRefailFlagOn({ asked }: { asked?: boolean; } = {}, read: () => CanaryState = () => readReenqueueState(REVIEWER_STATE_DIR, () => undefined)): boolean {
  return asked ?? machineryFlagOn(read(), SAME_HEAD_REFAIL_FLAG);
}

/**
 * The words that tell an agent WHICH repository a keyed order is about, appended to its prompt. A prompt names `gh` commands with
 * a bare number (`gh issue edit 7 ...`), and the session that runs one in the primary's checkout would edit the PRIMARY's row 7.
 */
export function repositoryNote(scope: Scope) {
  const repos = [scope.code && `code \`${scope.code.repo}\``, scope.tracker && `rows \`${scope.tracker.repo}\``].filter(Boolean).join(", ");
  return `\n\nREPOSITORY \`${scope.key}\` (${repos}). A number in this order belongs to THAT repository, not the primary's: put `
    + "`--repo <owner/name>` on every `gh` command that names one, and read its name as `<key>#<n>`.";
}
