/**
 * The orders of one tick, decided from its readings: the held rows and pull requests first, then the offer, the backlog and the epics, then the
 * routing and the drain, the last of which withholds the orders that start work.
 */
import { todayIso } from "../../../holds/waiting-condition.ts";
import { subjectRef } from "../../../review/review-attribution.ts";
import { REPO } from "../../../project/project-identity.ts";
import { START_CAUSES } from "../../../failures/cause-declaration.ts";
import { readTrunkRed, trunkRedOrders } from "../../../trunk/trunk-red.ts";
import { greenUnarmedOrders, type UnarmedFacts, reviewBlockedOrders, stalledPrOrders, STALL_REASONS_WITHOUT_A_CAUSE } from "../../pr-orders/pr-gate-readings.ts";
import { perPullRequestOrders, ownerlessAsks, ownerlessUnarmedOrders, withholdOutsideFollowUps, routeDeadOwnerRefusals, reviewOnlyRefs } from "../../pr-orders.ts";
import { sessionPrVerdictWakes } from "../../outside-session-pr.ts";
import { labJobFinishedOrders } from "../../lab-job-orders.ts";
import { rowCallCountOrders } from "../../row-call-count-orders.ts";
import { stallOrdersOrNone } from "../../claim-stall-tick.ts";
import { primaryStaleOrders } from "../../causes/org-health-host-drift.ts";
import { pipelineCodeownerReviewMissing, pipelineCodeownerReviewOrders, reviewBlocked } from "../../causes/pr-reviews.ts";
import { branchesToReplace } from "../../reads.ts";
import { declaredIdentities, type DeclaredIdentities } from "../../../review/review-trust.ts";
import { claimedRowAmendedOrders } from "../../causes/rows-amended.ts";
import { answerGivenOrders, answerGivenOrdersOrNone, answerOrders, bareAnswerLabelOrders, bareAnswerOrdersOrNone, blockedReferentOrders } from "../../causes/rows-answers.ts";
import { agedBacklogOrders, chairmanOrders, emptyShelfOrder, laneBacklogOrders } from "../../causes/rows-backlog.ts";
import { unclaimedBlockerClearedOrders } from "../../causes/rows-blocker-cleared.ts";
import { chairmanAnsweredOrders } from "../../causes/rows-chairman.ts";
import { closesUnresolvedOrders, incompleteRowOrders, partitionUnclaimed, rowBranchOrders, unclaimableRowOrders } from "../../causes/rows-claims.ts";
import { epicOrders, finishedEpicOrders } from "../../causes/rows-epics.ts";
import { fleetBatchOrders } from "../../causes/rows-fleet-batch.ts";
import { rowOffBoardOrders } from "../../causes/rows-off-board.ts";
import type { BoardFacts } from "../../rows-off-board.types.ts";
import { chairmanRowsOf, hierarchyOrders, offeredByShare, productRegionsOf, rowOrders } from "../../causes/rows-offer.ts";
import type { OfferHierarchy } from "../../rows-offer.types.ts";
import { blockerClearedOrders, hostDriftOrders } from "../../../work-gate.ts";
import { ownerOf } from "../../vocabulary.ts";
import { ownerlessAskFlagOn, prOwnerRoutingFlagOn, recheckFlagOn, outsideSessionPrFlagOn, rowReviewSkillFlagOn, sameHeadRefailFlagOn } from "../tick-decisions-and-flags/machinery-flag-readings.ts";

type DecideInput = {
        prs: any[]; readyRows: any[]; promotableRows?: any[]; chairmanBlocked?: any[]; nowMs?: number; recheck?: boolean; rowReviewSkill?: boolean; prOwnerRouting?: boolean; ownerlessAsk?: boolean; outsideSessionPr?: boolean; sameHeadRefail?: boolean;
        primaryPaced?: boolean;
        prFiles?: { number: number; files: string[]; changedFiles: number; }[];
        drain?: boolean; required?: string[] | null; epics?: any[]; answerOwed?: any[];
        key?: string; repo?: string; openRows?: any[]; unarmed?: number[] | UnarmedFacts | null;
        claimedComments?: { number?: number; comments?: { body?: string; id?: string; }[]; }[];
        rowBranches?: { branch: string; head: string; row: number; }[] | null;
        branchPrs?: { branch: string; number: number; state: string; }[] | null;
        hostDrift?: { unit: string; problem: string; detail: string; }[] | null;
        primaryDrift?: import("../../../update-primary.ts").PrimaryDrift | null;
        closings?: Map<number, number> | null; claimFacts?: import("../../claim-stall-tick/claim-row-readings.types.ts").ClaimFactsOfTick | null; trunkRed?: ReturnType<typeof readTrunkRed>;
        baseTip?: { sha: string; date: string; } | null;
        claimStalls?: import("../../../claims/claim-stall.ts").StallOrder[]; offBoard?: BoardFacts[] | null;
        callCountSignals?: { row: number; session: string; calls: number; }[];
        bareAnswerLabels?: ReturnType<typeof bareAnswerLabelOrders>; answerGiven?: ReturnType<typeof answerGivenOrders>;
        labJobs?: NonNullable<ReturnType<typeof import("../../lab-job-orders.ts").recordOf>>[] | null;
        claimRefusals?: Record<string, { reason: string; ticks: number; }>;
        engineerStarts?: { at: number; kind: string; }[]; projectDeclaration?: Parameters<typeof productRegionsOf>[0]; shareLog?: (line: string) => void; shareMemory?: { stateDir: string; now?: number; };
        offerHierarchy?: OfferHierarchy;
        waitFacts?: import("../../../holds/wait-condition.ts").WaitFacts | null;
        identities?: DeclaredIdentities;
};

type DecidedOrders = {
    session: string; cause: string; subject: string; discriminator: string;
    prompt: string; causeKey: string;
}[];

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
 *        the API says nothing has armed, or (agent-org#488) `UnarmedFacts` from `settleUnarmedPrs`: the ones the gate did not arm, with the count it held. It DEFAULTS TO `null`, which is "not asked or refused"
 *        and emits no order: a caller that cannot make that read must never produce a false all-clear, and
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
 *
 * Ordering: a cause for a row a session already holds outranks every cause that offers new work. An answer owed to a stopped session comes straight after a red `main`, because another session is already stopped waiting on it. Within the held rows an unread constraint (`claimedRowAmendedOrders`) comes before a cleared blocker, because work done against a rule nobody applied may have to be thrown away. A held row whose last blocker closed is not waiting on a decision, so it outranks the offer. Work that already exists outranks work nobody has started. The unclaimed clearing is not gated on the shelf being empty, so a long Ready queue cannot silence it. The fleet batch comes after the named rows, since a named row to fix outranks a standing sweep. Unfiled and finished epics come after the lane orders, since the supply of real work goes first. A conflicting pull request is in no other cause's population, so it is told to its author here. The pool's backlog count uses `ownerOf`, not `laneOwnerOf`, since an engineer offered a `fleet-gated` row would queue for a worker box. A drain withholds only the START causes, and the ownerless asks are appended after it, since an approved pull request's ask is never withheld.
 *
 * @param input the pull requests, rows, readings and flags `decide` is made from
 * @param input.prs the open pull requests
 * @param input.readyRows the Ready rows
 * @param input.promotableRows the backlog rows carrying no unpickable label, or `[]` when refused
 * @param input.chairmanBlocked the rows waiting on the chairman, oldest first
 * @param input.prFiles the files of the open pull requests B4 may compare; `[]` means no overlap is knowable
 * @param input.drain whether the org is draining, which withholds the START causes
 * @param input.required the checks that can block a merge, or `null` when they could not be read
 * @param input.epics the open epic rows with their sub-issue summary, or `[]`
 * @param input.answerOwed the rows owing an answer
 * @param input.openRows every open row
 * @param input.unarmed the green, unheld pull requests nothing armed, or `null` when not asked
 * @param input.claimedComments the comments on the claimed rows, or `[]` when not asked or refused
 * @param input.rowBranches every branch on `origin` ending in `-<digits>`, or `null` when not asked or refused
 * @param input.branchPrs the pull requests on those branches, or `null` when not asked
 * @param input.hostDrift the host's drift findings, or `null` when not asked
 * @param input.primaryDrift where the primary stands against `origin/main`, or `null` when not asked
 * @param input.closings when each blocker closed, or `null` when not asked or refused
 * @param input.claimFacts the claim-stall tick's reading of every claimed row; omitted means not asked
 * @param input.trunkRed the facts about a red `main`, or `null` when it is green or unread
 * @param input.baseTip `main`'s tip commit, read only on a red tick, or `null` when unknown
 * @param input.claimStalls the claim-stall orders; none when omitted
 * @param input.offBoard each open row's Project 1 membership, or `null` when not asked
 * @param input.key the cause key's scope
 * @param input.repo the repository the orders are about
 * @param input.callCountSignals the rows with too many calls made while holding them
 * @param input.bareAnswerLabels the built orders for bare `answer:` labels
 * @param input.labJobs the lab jobs that ended for a row, or `null` when refused
 * @param input.claimRefusals each offered row's consecutive-refusal streak; omitted means not asked
 * @param input.nowMs the clock the windows are read against; `Date.now()` when omitted
 * @param input.recheck the `RECHECK_FLAG` reading; read from the flag when omitted
 * @param input.rowReviewSkill the `ROW_REVIEW_SKILL_FLAG` reading; read from the flag when omitted
 * @param input.prOwnerRouting the `PR_OWNER_ROUTING_FLAG` reading; read from the flag when omitted
 * @param input.ownerlessAsk the `OWNERLESS_ASK_FLAG` reading; read from the flag when omitted
 * @param input.outsideSessionPr the `SESSION_PR_OUTSIDE_FLAG` reading; read from the flag when omitted
 * @param input.sameHeadRefail the `SAME_HEAD_REFAIL_FLAG` reading; read from the flag when omitted
 * @param input.answerGiven the built orders for answers given
 * @param input.engineerStarts the last engineer starts, when read
 * @param input.projectDeclaration the declaration that says which rows are product
 * @param input.shareLog where a share line is said
 * @param input.shareMemory the share memory's state directory and clock
 * @param input.shareMemory.stateDir the directory the share memory is kept in
 * @param input.shareMemory.now the clock the share memory is read against
 * @param input.offerHierarchy the chairman's verified rows and the milestone ranking, when read
 * @param input.waitFacts the facts a ready row's body `Waiting-for:` line is read against
 * @param input.identities who the org declares; omitted reads the host
 * @param input.primaryPaced whether the primary's tracker lanes were skipped by pacing this tick, so the open rows are not a read the shelf can be stocked from
 */
export function decide(input: DecideInput): DecidedOrders {
  const { ownerRouting, wakes, asks } = routingReads({ prs: input.prs, required: input.required ?? null, nowMs: input.nowMs, identities: input.identities, prOwnerRouting: input.prOwnerRouting, ownerlessAsk: input.ownerlessAsk, outsideSessionPr: input.outsideSessionPr });
  const orders = heldOrdersOf(input);
  const offer = offerOf(input);
  orders.push(...offerOrdersOf(input, offer), ...shelfOrdersOf(input, offer), ...backlogOrdersOf(input), ...lateOrdersOf(input, { ownerRouting }));
  const routed = routedOrdersOf({ orders, ownerRouting, prs: input.prs, identities: input.identities, asks, wakes });
  return [...drainWithheldOrders({ routed, drain: input.drain ?? false }), ...ownerlessUnarmedOrders(asks)];
}

function heldOrdersOf(input: DecideInput): DecidedOrders {
  const { prs, required = null, baseTip, openRows = [], claimedComments = [], trunkRed, primaryDrift, answerOwed = [], closings, claimFacts, claimStalls, bareAnswerLabels, answerGiven, labJobs, nowMs, recheck, rowReviewSkill, sameHeadRefail, identities } = input;
  const orders = [...trunkRedOrders(trunkRed), ...primaryStaleOrders(primaryDrift), ...answerOrders(answerOwed)];
  orders.push(...claimedRowAmendedOrders(openRows, claimedComments));
  orders.push(...blockerClearedOrders(openRows, { today: todayIso(), nowMs: Date.now(), openPrs: prs, closings, claimFacts }));
  orders.push(...stallOrdersOrNone(claimStalls), ...bareAnswerOrdersOrNone(bareAnswerLabels), ...answerGivenOrdersOrNone(answerGiven), ...labJobFinishedOrders(openRows, labJobs, Date.now()));
  orders.push(...perPullRequestOrders(prs, required, { baseTip, now: { nowMs, recheck: recheckFlagOn({ asked: recheck }), rowReviewSkill: rowReviewSkillFlagOn({ asked: rowReviewSkill }), sameHeadRefail: sameHeadRefailFlagOn({ asked: sameHeadRefail }), identities } }), ...closesUnresolvedOrders(prs));
  return orders;
}

function offerOf(input: DecideInput) {
  const { readyRows, prFiles = [], rowBranches, branchPrs, openRows = [], offerHierarchy, waitFacts } = input;
  return partitionUnclaimed(readyRows, prFiles, { rowBranches, branchPrs, openRows, chairmanRows: chairmanRowsOf(offerHierarchy), waitFacts });
}

function offerOrdersOf(input: DecideInput, offer: ReturnType<typeof offerOf>): DecidedOrders {
  const { readyRows, rowBranches, branchPrs, prs, offerHierarchy, engineerStarts, projectDeclaration, shareLog, shareMemory, primaryPaced = false, claimRefusals, openRows = [], closings, primaryDrift } = input;
  return [
    ...rowBranchOrders(readyRows, { rowBranches, openPrs: prs, branchPrs }), ...incompleteRowOrders(readyRows),
    ...rowOfferOrders({ offerable: offer.offerable, offerHierarchy, engineerStarts, projectDeclaration, shareLog, shareMemory, primaryPaced, rowBranches, branchPrs, claimRefusals }),
    ...hierarchyOrders(offerHierarchy, { yielding: offer.yielding, openRows, prs }),
    ...unclaimedClearedOrdersOf({ openRows, closings, primaryDrift }),
  ];
}

function shelfOrdersOf(input: DecideInput, offer: ReturnType<typeof offerOf>): DecidedOrders {
  const { promotableRows = [], key } = input;
  const poolPromotable = promotableRows.filter((r) => ownerOf(r) === null);
  const shelf = emptyShelfOrder({ offerable: offer.offerable, blocked: offer.blocked, promotable: poolPromotable.length, key });
  return shelf ? [shelf] : [];
}

function backlogOrdersOf(input: DecideInput): DecidedOrders {
  const { promotableRows = [], readyRows, epics = [], openRows = [], callCountSignals } = input;
  return [
    ...laneBacklogOrders(promotableRows, readyRows), ...agedBacklogOrders(promotableRows),
    ...epicOrders(epics, readyRows), ...finishedEpicOrders(epics),
    ...blockedReferentOrders(openRows, readyRows), ...rowCallCountOrders(callCountSignals),
    ...fleetBatchOrders(openRows),
  ];
}

function lateOrdersOf(input: DecideInput, routing: { ownerRouting: boolean; }): DecidedOrders {
  const { unarmed = null, key, repo, prs, required = null, identities, nowMs, prFiles = [], hostDrift, offBoard, chairmanBlocked = [] } = input;
  return [
    ...greenUnarmedOrdersOf({ unarmed, key, repo }),
    ...reviewBlockedAfterRouting({ prs, required, identities, ownerRouting: routing.ownerRouting }),
    ...stalledPrOrders(prs, { required, reasons: STALL_REASONS_WITHOUT_A_CAUSE, nowMs }),
    ...pipelineCodeownerReviewOrders(pipelineCodeownerReviewMissing(prs, prFiles)),
    ...hostDriftOrders(hostDrift), ...rowOffBoardOrders(offBoard),
    ...chairmanOrders(chairmanBlocked, nowMs), ...chairmanAnsweredOrders(chairmanBlocked),
  ];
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
  const asks = ownerRouting && ownerlessAskFlagOn({ asked: ownerlessAsk }) ? ownerlessAsks(prs, { required, nowMs, declared: identities ?? declaredIdentities() }) : new Map();
  return { ownerRouting, wakes, asks };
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
 * The class guards `promote` on a `Head:` line, so `originSha` must be the head this tick read, or the class always holds.
 *
 * @param seams the open rows and the two readings the backoff and the guard are made from
 * @param seams.openRows every open row's Project 1 membership source, or the all-open list
 * @param seams.closings when each blocker closed, or null for "not asked or refused"
 * @param seams.primaryDrift where the primary stands against `origin/main`, or null for "not asked"
 * @returns the orders
 */
function unclaimedClearedOrdersOf({ openRows, closings, primaryDrift }: { openRows: any[]; closings?: Map<number, number> | null; primaryDrift?: import("../../../update-primary.ts").PrimaryDrift | null; }): ReturnType<typeof decide> {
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
  return ownerRouting ? routeDeadOwnerRefusals(withholdOutsideFollowUps(orders, prs, { declared: identities ?? declaredIdentities(), asks, wakes }), prs) : orders;
}

/**
 * The drain withholding: a window stops the org TAKING ON work (`START_CAUSES` is the whole statement of
 * what that means), not finishing what is in flight, so the withheld orders are dropped HERE and at no
 * producer. A cause added without classifying it is caught by `work-gate.test.ts`, not left to survive a window.
 *
 * @param seams the routed orders and whether the org is draining
 * @param seams.routed the orders after the routing
 * @param seams.drain whether the org is draining
 * @returns the orders that survive a drain, or all of them when it is not
 */
function drainWithheldOrders({ routed, drain }: { routed: ReturnType<typeof decide>; drain: boolean; }): ReturnType<typeof decide> {
  return drain ? routed.filter((o) => !START_CAUSES.includes(o.cause)) : routed;
}
