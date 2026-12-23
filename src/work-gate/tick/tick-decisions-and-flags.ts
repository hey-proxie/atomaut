import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { CLAIM_LABEL } from "../../claims/claim-labels.ts";
import { todayIso, ANSWER_PREFIX } from "../../waiting-condition.ts";
import { subjectMention, subjectRef } from "../../review/review-attribution.ts";
import { machineryFlagOn, type CanaryState } from "../../org-health/fleet-build-readings.ts";
import { RECHECK_FLAG } from "../shared-file-orders.ts";
import { REPO } from "../../project-identity.ts";
import { homeProjectDeclaration } from "../../project-config.ts";
import { verifyCheckoutOf, withVerifyStamps } from "../../verify-stamp.ts";
import { START_CAUSES } from "../../cause-declaration.ts";
import type { ChangeRef, TicketPort } from "../../ticket-port/port.ts";
import { githubTicketAdapter, TRACKER } from "../../ticket-port/github-adapter.ts";
import { readTrunkRed, trunkOfCodeRepository, trunkRedOrders } from "../../trunk-red.ts";
import { recordTickFailures as recordFailuresOf } from "../../failure-recorders.ts";
import { readJsonObject } from "../../claim-stall/stall-causes-and-claim-readings.ts";
import { writeJsonObject } from "../../claims/claim-stall.ts";
import { requiredWhenNeeded, greenUnarmedOrders, type UnarmedFacts, reviewBlockedOrders, stalledPrOrders, STALL_REASONS_WITHOUT_A_CAUSE, ownerOfPr, ROW_REVIEW_SKILL_FLAG, PR_OWNER_ROUTING_FLAG, SAME_HEAD_REFAIL_FLAG, acceptanceGateOf, firstRefusalOf, treeWideGuardVerdict, settleOutsideArm, settleOutsideRefusals } from "../pr-orders/pr-gate-readings.ts";
import { perPullRequestOrders, OWNERLESS_ASK_FLAG, ownerlessRedPrs, ownerlessAsks, ownerlessUnarmedOrders, withholdOutsideFollowUps, routeDeadOwnerRefusals, reviewOnlyRefs } from "../pr-orders.ts";
import { SESSION_PR_OUTSIDE_FLAG, sessionPrVerdictWakes } from "../outside-session-pr.ts";
import { allSlotsHeld } from "../../suite-slot-hold.ts";
import { treeWideGuardFilesIn, runTreeWideGuards, outsideGuardsOn, shadowGuardsVerdict, guardSweepJobOf, namedJobOf } from "../../lib/tree-wide-guard-org-side.ts";
import { outsideOwnedPathsOn, ownedPathsVerdict, ownedPathsJobOf, shadowOwnedPathsVerdict } from "../../owned-path-signoff.ts";
import { readFileSync } from "node:fs";
import { newestPerName } from "../../newest-check-run.ts";
import { decisionSwitchesPath, readSwitches } from "../../decision-provider.ts";
import { HOME_SETTINGS } from "../../project-config.ts";
import { printDiagnostic, processState } from "../../triage-provider.ts";
import { checkoutPullRequestMerge, orgSideAcceptanceEligibility, orgSideAcceptanceVerdict, installPullRequestCheckout, releasePullRequestCheckout, outsideAcceptanceOn, shadowAcceptanceVerdict, type OrgSideVerdict } from "../../acceptance-commands.ts";
import { labJobFinishedOrders, readLabJobRecords, readDispatchedLabJobs } from "../lab-job-orders.ts";
import { declaresReadyWhenUnblocked, githubReadyIo, promoteReadyWhenUnblocked, reportReadyWhenUnblocked } from "../ready-when-unblocked.ts";
import { withWaitingEdges } from "../pr-waits.ts";
import { withScopedPrOwners, resolverDefectsOf } from "../pr-owners.ts";
import type { ResolverDefect } from "../pr-owners.ts";
import { rowCallCountOrders } from "../row-call-count-orders.ts";
import { stallOrdersOrNone } from "../claim-stall-tick.ts";
import { armedAlready, EXIT as ARM_EXIT, runArmPr } from "../../arm-pr.ts";
import { primaryStaleOrders } from "../causes/org-health-host-drift.ts";
import { baseTipWhenRed, shouldBeMerging } from "../causes/pr-checks.ts";
import { readEjections, readReenqueueState, requeueEjected } from "../causes/pr-ejected.ts";
import { patchUnchangedSince, pipelineCodeownerReviewMissing, pipelineCodeownerReviewOrders, refusalCommitOf, reviewBlocked, withEvidenceLabelAges, withPatchIds, withCheckMarkers } from "../causes/pr-reviews.ts";
import { REVIEW_STATE, reviewStateOf } from "../pr-state.ts";
import { EXIT, conditionalFor, defaultRun, inRepo, isGhRun, readPrs, readWithFirstWaveTogether, repoNow, standingFor } from "../reads/read-memo-and-exit.ts";
import { branchesToReplace, readArming, readOpenRows, readPromotableRows, readReadyRows } from "../reads.ts";
import { type Budget, budgetLine } from "../../gh-conditional.ts";
import { INSIDE, declaredIdentities, reviewTrustOf, type DeclaredIdentities } from "../../review/review-trust.ts";
import { claimedRowAmendedOrders } from "../causes/rows-amended.ts";
import { answerGivenOrders, answerGivenOrdersOrNone, answerOrders, bareAnswerLabelOrders, bareAnswerOrdersOrNone, blockedReferentOrders, endedSessionLabels, liveWorkspaceLabels, rowsOwingAnswers } from "../causes/rows-answers.ts";
import { agedBacklogOrders, chairmanOrders, emptyShelfOrder, laneBacklogOrders } from "../causes/rows-backlog.ts";
import { type BlockerClearedDrop, clearingAskWindow, holderWaitingOn, staleClearing, unclaimedBlockerClearedOrders, unclaimedClearings } from "../causes/rows-blocker-cleared.ts";
import { chairmanAnsweredOrders, readChairmanBlocked } from "../causes/rows-chairman.ts";
import { closesUnresolvedOrders, incompleteRowOrders, partitionUnclaimed, rowBranchOrders, unclaimableRowOrders } from "../causes/rows-claims.ts";
import { epicOrders, finishedEpicOrders } from "../causes/rows-epics.ts";
import { fleetBatchOrders } from "../causes/rows-fleet-batch.ts";
import { type BoardFacts, readRowsOffBoard, rowOffBoardOrders } from "../causes/rows-off-board.ts";
import { type OfferHierarchy, chairmanRowsOf, hierarchyOrders, offeredByShare, productRegionsOf, rowOrders } from "../causes/rows-offer.ts";
import { blockerClearedOrders, hostDriftOrders, rowsWithOpenPr, trackerReadings } from "../../work-gate.ts";
import { type ArmingPort, MAX_ROW_ORDERS_PER_TICK, NOT_STARTABLE, REVIEWER_STATE_DIR, type Scope, type ScopeRepository, aimOf, comparablePrFiles, declaredBlockers, labelsOf, ownerOf, sessionOf, tagged } from "../vocabulary.ts";
import { attempt } from "../../lib/attempt.ts";
import { commandProgram } from "../../command-program.ts";

/**
 * THE GATE COULD SEE A ROW BECOME RUNNABLE AND HAD NOBODY TO TELL -- #2027.
 *
 * MEASURED 2026-09-22. PR #1957 merged at 21:26:01Z and closed #1948 one second later, leaving #1908 --
 * `in-progress`, `session:worker-capture` -- with every blocker closed and six rows queued behind it. The
 * `work:gate` run 31 minutes later emitted NO CAUSE FOR `worker-capture` AT ALL. `ready-row-unclaimed`
 * skips it (claimed, and not `ready`), and every other cause addresses a session that does NOT hold the
 * row: the whole causal vocabulary was written for the unclaimed pool.
 *
 * `prompt:session` IS NOT THE FALLBACK. It refused with `NOT PROMPTED: "worker-capture" is working`, and
 * at the time a refused prompt was dropped rather than queued. What actually delivered the news was
 * `answer:worker-capture` applied to #1908 BY HAND -- a label meaning "someone owes you an answer"
 * pressed into service as "your work is unblocked", two meanings in one namespace, which is the exact
 * collision `row-file.ts`'s own header records for `session:`.
 *
 * ONCE PER ROW PER CLEARING, AND THE KEY IS THE SET THAT CLEARED. `fleetBatchOrders` learned this from
 * #1799: a key that names the state re-fires when the state moves and stays quiet while it does not. So
 * the closed blockers' numbers are IN the key -- the same row blocked again on a new row and cleared
 * again is a NEW question and reaches its holder, while an unchanged clearing is one order, not one every
 * tick.
 *
 * A ROW WITH NO BLOCKER AT ALL IS NOT A CLEARING. `blockedBy.nodes` empty means nothing ever blocked it,
 * and every claimed row in the tracker would otherwise be announced as freshly unblocked on the first
 * tick after this shipped -- a cause that fires on every member of its population the day it lands is
 * noise, and noise is how a real signal gets filtered out.
 *
 * AND NEITHER IS A ROW STILL WAITING ON SOMETHING ELSE. `waitingOn` is asked in full, so a row whose
 * `blockedBy` cleared while its `Not-before:` is still in the future, or which owes an answer, is not
 * announced as runnable. The rule this file already applies to the offer path applies here: a declared
 * wait shelves the row, and the LAST of a row's conditions to clear is the one that frees it.
 *
 * AND NOT A ROW THE FLEET HOLDS (#2186). This asks `fleetWaitingOn`, not `waitingOn`, because the split
 * between them was drawn for the OFFER path -- whether a row is reachable by the engineer pool -- and this
 * cause is not that: it addresses the session that already holds the row and says "PICK IT BACK UP". For
 * that caller a live `Fleet-hold-until:` is as disqualifying as an open `blockedBy` edge. Measured
 * 2026-09-23: #2114's holder was woken at 15:37Z for a row the fleet held until 22:00Z, while the same
 * tick's shelf line said so. The hold clears itself, so the order goes out the tick after it passes.
 *
 * AND NOT A HOLDER WHO HAS ALREADY RESUMED (#2161). An open pull request whose `Closes:` names the row is
 * the holder's own answer to this cause: they picked the row back up, built it and opened the PR, and
 * "PICK IT BACK UP" is then a question with a known answer. Measured 2026-09-23 on three rows: 6m56s past a
 * green draft (#2031), 1m47s (#2145), and 2m24s after APPROVED and in the merge queue (#2170) -- and
 * because this is an ACTION cause `wake`'s twenty-minute expiry re-offers it for as long as the key still
 * matches, so the bound is `MAX_DELIVERIES` and reaching it labels a built, green row `needs:chairman`.
 * THE PR IS THE DISCRIMINATOR, on `worker-judge`'s argument on the row: an open PR means ACTED ON. `prs` is the read
 * `draftOrder` already made, so the narrowing spends no call and does not touch `GH_READS`. #3451 OVERTURNED THE SECOND HALF of that
 * argument, "a claim timestamp is not one": a claim is REFUSED while a `blockedBy` edge is open, so a holder that claimed after
 * the last blocker closed was told by the claim itself, and "abandoned after claiming" is `claim-stall`'s to find, not this
 * cause's (#3390: claimed 101 s after the clearing, woken 91 minutes later, 1 min 46 s after its PR opened). `claimFacts` carries
 * what the claim-stall tick already read, and a drop is returned with its reason beside the orders -- see `staleClearing`.
 *
 * #2741: A CLEARING THAT DOES NOT RECUR BACKS OFF THE SAME WAY `unclaimedBlockerClearedOrders` DOES.
 * `closings` says when each blocker closed, and the causeKey then carries `promotionAskWindow`'s suffix
 * exactly as that function's does -- one ask at once, again at 6h and 24h, then every 72h for ever. A
 * `Not-before:`/`answer:`/`blockedBy` cycle that changes nothing about the row does not reopen the first
 * window: #1756 escalated twice in one day because the pre-#2741 key never changed and this is an ACTION
 * cause, so answering `answer:ceo` correctly reset the counter and the twenty-minute expiry rebuilt the
 * same six deliveries from zero. WITHOUT `closings` (`null`, or an old caller) every ask is the unstaged
 * first one, which is the behaviour before this backoff existed and what a refused read must fall back to.
 *
 * INCIDENT BEHIND THE ORDER'S TEXT (moved out of it, #3444: the agent reading the order cannot use it):
 * no other cause addresses a session that already holds a row. On 2026-09-22 #1908's last blocker closed at 21:26:02Z, the next tick said
 * nothing to `worker-capture`, and six rows sat behind it until a label meant for something else was applied by hand.
 *
 * @param rows every open row
 * @param [today] the ISO date the declared-field waits are read against
 * @param [nowMs] the clock a timestamped hold is read against, injected so a test moves time
 * @param seams the reads this cause takes BEYOND `rows` itself, bundled so a 5th positional parameter does not join `nowMs` (`max-params`)
 * @param [seams.openPrs] `readPrs`'s open pull requests. OMITTED MEANS "NOT ASKED", and the cause then behaves exactly as before #2161: it fails toward telling the holder, never toward silence
 * @param [seams.closings] `readRecentlyClosed`'s map, or `null` for "not asked or refused" -- see this function's own header for what that falls back to
 * @param [seams.claimFacts] (#3451) the claim-stall tick's reading of every claimed row (`onFacts`). OMITTED MEANS NOT ASKED (no drop, no line); `null` is a tick that read no claim, which keeps every order and says so
 * @returns `drops` are the orders NOT emitted and why; `log` is every line the tick prints about them
 */
export function blockerClearedReading(rows: any[], today: string = todayIso(), nowMs: number = Date.now(), { openPrs = [], closings = null, claimFacts }: { openPrs?: any[]; closings?: Map<number, number> | null; claimFacts?: import("../claim-stall-tick.ts").ClaimFactsOfTick | null; } = {}): {
    orders: { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; }[];
    drops: BlockerClearedDrop[]; log: string[];
} {
  const reading: ReturnType<typeof blockerClearedReading> = { orders: [], drops: [], log: [] };
  const resumed = rowsWithOpenPr(openPrs);
  for (const row of rows ?? []) {
    const outcome = clearedOutcomeFor(row, { resumed, today, nowMs, closings, claimFacts });
    if (outcome === null) continue;
    reading.log.push(...outcome.log);
    if (outcome.drop !== null) {
      reading.drops.push(outcome.drop);
      continue;
    }
    reading.orders.push(outcome.order!);
    if (reading.orders.length >= MAX_ROW_ORDERS_PER_TICK) break;
  }
  return reading;
}

/** The per-row readings `blockerClearedReading` hands to `clearedOutcomeFor`. */
type ClearedSeams = {
  resumed: (row: any) => boolean;
  today: string;
  nowMs: number;
  closings: Map<number, number> | null;
  claimFacts?: import("../claim-stall-tick.ts").ClaimFactsOfTick | null;
};

/** What ONE row gives `blockerClearedReading`: the lines to print, the drop when the clearing is stale, the order when it is not. */
type ClearedOutcome = {
  log: string[];
  drop: BlockerClearedDrop | null;
  order: ReturnType<typeof blockerClearedReading>["orders"][number] | null;
};

/**
 * What ONE row gives `blockerClearedReading`, or `null` when the row is not a claim holder this cause may
 * order on: no session, no claim label, no declared blockers, resumed by an open pull request, still
 * waiting on something else, or between ask windows.
 *
 * THE LINE THAT MAKES `cleared` MEAN CLEARED is `holderWaitingOn`: `waitingOn` reports an OPEN `blockedBy`
 * node before anything else, so passing it is what proves every declared number above is closed -- and it
 * covers the other conditions in the same breath, which is why `declaredBlockers` does not re-ask.
 *
 * @param row the open row
 * @param seams the row's claim-holder readings: `resumed` from `rowsWithOpenPr`, the declared waits' `today` and `nowMs`, the clearing windows' `closings`, and the claim-stall tick's `claimFacts`
 * @returns the lines, the drop and the order for the row, or `null` when the row is skipped
 */
function clearedOutcomeFor(row: any, seams: ClearedSeams): ClearedOutcome | null {
  const session = sessionOf(row);
  const cleared = declaredBlockers(row);
  if (!session || !labelsOf(row).includes(CLAIM_LABEL) || cleared === null) return null;
  if (seams.resumed(row)) return null;
  if (holderWaitingOn(row, seams.today, seams.nowMs)) return null;
  const window = clearingAskWindow(cleared, seams.nowMs, seams.closings);
  if (!window) return null;
  const causeKey = `${session}/blocker-cleared/row-${subjectRef(row.repoKey, row.number)}/${cleared.join(".")}${window.suffix}`;
  const verdict = staleClearing({ row, cleared, causeKey, closings: seams.closings, claimFacts: seams.claimFacts, nowMs: seams.nowMs });
  return verdict.drop === null ? { log: verdict.log, drop: null, order: blockerClearedOrderOf({ row, session, cleared, causeKey }) } : { log: verdict.log, drop: verdict.drop, order: null };
}

/**
 * The `blocker-cleared` order for one row whose clearing passed every check: the holder is told the row is
 * theirs again, and what to say in a FIELD if it is still not runnable.
 *
 * @param seams the row and its cleared reading
 * @param seams.row the open row
 * @param seams.session the row's session, from `sessionOf`
 * @param seams.cleared the numbers of the blockers that closed
 * @param seams.causeKey the dedup key `wake`'s ledger sees
 * @returns the order
 */
function blockerClearedOrderOf({ row, session, cleared, causeKey }: { row: any; session: string; cleared: number[]; causeKey: string; }): ReturnType<typeof blockerClearedReading>["orders"][number] {
  return {
    session,
    cause: "blocker-cleared",
    subject: `row-${subjectRef(row.repoKey, row.number)}`,
    discriminator: cleared.join("."),
    prompt: blockerClearedPrompt(row, cleared),
    causeKey,
  };
}

/**
 * The `blocker-cleared` order's prompt: the row is the holder's again and is no longer blocked, and what
 * to say if it is still not runnable.
 *
 * @param row the open row
 * @param cleared the numbers of the blockers that closed
 * @returns the prompt
 */
function blockerClearedPrompt(row: any, cleared: number[]): string {
  return `${subjectMention(row)} IS YOURS AND IS NO LONGER BLOCKED. Every row it declared a dependency on `
    + `is now closed: ${cleared.map((n) => `#${n}`).join(", ")}.\n`
    + "PICK IT BACK UP; you already hold the claim, so nothing else will offer it.\n"
    + "IF IT IS STILL NOT RUNNABLE, say so in a FIELD, not a comment: "
    + `\`gh issue edit ${row.number} --add-blocked-by <n>\`, a \`Not-before: YYYY-MM-DD\` line, or `
    + `\`${ANSWER_PREFIX}<session>\` if you wait on a decision. Each clears itself.`;
}

/**
 * agent-org#1648: the numbers of the red, chairman-opened pull requests NO ORDER REACHES. With `prs.ownerlessAsk` and `prs.ownerRouting` both on, every one is asked of `OWNERLESS_ASK_SESSION`, so none is unreached. `null` when the pull requests are unread.
 * @param prs the open pull requests, or null when they are unread
 * @param required the checks that can block a merge, or null when they are unread
 */
export function ownerlessUnreached(prs: any[] | null, required: string[] | null): number[] | null {
  if (prs === null) return null;
  if (ownerlessAskFlagOn() && prOwnerRoutingFlagOn()) return [];
  return ownerlessRedPrs(prs, required).map((pr) => pr.number);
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

export function readHostDrift(): { unit: string; problem: string; detail: string; }[] | null {
  const run = spawnSync(process.execPath, [commandProgram("host:check"), "--json"], { encoding: "utf8" });
  if (run.status !== 0 || typeof run.stdout !== "string") return null;
  try {
    const parsed = JSON.parse(run.stdout);
    return parsed?.asked === true && Array.isArray(parsed.findings) ? parsed.findings : null;
  } catch {
    return null;
  }
}

/**
 * The lab jobs that ended for a row (#2729), or `null` when the directory exists and cannot be read -- SAID on stderr, and
 * emitting nothing, since "could not look" is not "nothing ended". A local disk read: it adds nothing to `GH_READS`.
 * @param [read] the reader of the lab job records, the real one unless a test hands it another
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
 * The lab jobs dispatched and not yet ended (#3007), or `null` when the read was refused -- SAID on stderr, and `null`, never `[]`: an
 * empty list reads as "nothing waits". A local `ps`: it adds nothing to `GH_READS`.
 * @param [read] the reader of the dispatched lab jobs, the real one unless a test hands it another
 */
export function dispatchedLabJobsOrSay(read: typeof readDispatchedLabJobs = readDispatchedLabJobs) {
  try {
    return read();
  } catch (err) {
    process.stderr.write(`COULD NOT READ dispatched lab jobs: ${String((err as any)?.message ?? err).split("\n")[0]}\n`);
    return null;
  }
}

/**
 * `readRowsOffBoard`, saying on stderr when it could not ask (split out of `main`, which sits on `complexity`'s limit).
 * A refused read emits no order and MUST NOT read as a clean board, so the difference is written where the tick log reads.
 *  @param [log] where a refused read is said, stderr by default
 *  @param [pools] where the read leaves the GraphQL pool it saw (#3448)
 *  @param [run] the `gh` call, the real one unless a test hands it another
 */
export function rowsOffBoardOrSay(log: (line: string) => void = (line) => process.stderr.write(line), pools: import("../../org-health/claim-and-tick-readings.ts").PoolReading[] = [],
  run: typeof defaultRun = defaultRun) {
  const facts = readRowsOffBoard(run, pools);
  if (facts === null) {
    log("CANNOT ASK which open rows are off Project 1: the read was refused. row-off-board was NOT evaluated "
      + "this tick, and that silence is not a clean board.\n");
  }
  return facts;
}

/**
 * A CLAIMED row `blockerClearedOrders` would ask about -- the same conditions that function screens
 * with EXCEPT `resumed`, which needs `openPrs` that this gate site does not carry (`main`/`trackerReadings`
 * read `closings` before `code.prs` exists in a split-repo scope, #2618). Ignoring it makes this a
 * SUPERSET of `blockerClearedOrders`' own population, never a narrower one: an already-resumed row pays
 * for a `closings` read it turns out not to need, exactly as `unstaged first ask` already tolerates for a
 * refused one.
 * @param rows every open row
 * @param [today] the ISO date the declared-field waits are read against
 * @param [nowMs] the clock a timestamped hold is read against
 */
export function anyBlockerClearingCandidate(rows: any[], today: string = todayIso(), nowMs: number = Date.now()): boolean {
  return (rows ?? []).some((row) => sessionOf(row) && labelsOf(row).includes(CLAIM_LABEL)
    && declaredBlockers(row) !== null && !holderWaitingOn(row, today, nowMs));
}

/**
 * a11ign#5169 (the wiring of #5128): THE TICK HOLDS THE GRAPHQL BUDGET AND SAYS WHAT IT SPENT. `gate.restConditional` is the marker file
 * (`restConditionalOn`); off, nothing here runs and the gate's reads are the ones it has always made.
 *
 * A CAUSE OVER ITS SHARE IS CUT BACK FIRST. The cap is one number for the whole tick, so without more one cause's runaway (a `pr list` per repository, say)
 * would spend what the others needed and the refusals would land on whoever asked last. A cause that already holds more than `CAUSE_SHARE` of the cap is
 * refused once the tick has spent `CUT_BACK_FROM` of it, so the last quarter is for causes still under their share; below that line nobody is refused for
 * the share, and at the cap everybody is (`budgetOf`).
 */
export const CAUSE_SHARE = 0.5;
export const CUT_BACK_FROM = 0.75;

export function cutBackFirst(budget: Budget): Budget {
  return {
    ...budget,
    spend(cause: string, points: number): boolean {
      const { total, cap, byCause } = budget.summary();
      const overShare = (byCause[cause] ?? 0) > cap * CAUSE_SHARE;
      if (overShare && total + points > cap * CUT_BACK_FROM) return false;
      return budget.spend(cause, points);
    },
  };
}

/**
 * The two lines the tick leaves for the live hour (#5169): the GraphQL spend by cause, and how many of the REST reads came back `304`.
 * @param budget the GraphQL budget the tick has spent from
 * @param rest the REST reads the tick made, and how many of them came back `304`
 * @param rest.asked how many REST reads the tick made
 * @param rest.notModified how many of those reads came back `304`
 */
export function tickReadingLines(budget: Budget, rest: { asked: number; notModified: number; }): string[] {
  return [budgetLine(budget.summary()), `gate-rest: ${rest.notModified} of ${rest.asked} conditional reads answered 304`];
}

/**
 * The rows a scope without a tracker finds its pull requests' owners in: the primary tracker's, with the repository they live in and where the session labels' ending is read.
 * @param rows the primary tracker's open rows
 */
export type HomeRows = { rows: any[]; repo: string; io?: Parameters<typeof withScopedPrOwners>[2]["io"]; };

/**
 * The primary tracker's open rows, handed to the scopes that have none of their own; `undefined` when the declaration names no primary tracker.
 * @param rows the primary tracker's open rows
 */
export function homeRowsOf(rows: any[]): HomeRows | undefined {
  const repo = homeProjectDeclaration().tracker.find((entry) => entry.key === "")?.repo;
  return repo === undefined ? undefined : { rows, repo, io: { agents: liveWorkspaceLabels, ended: endedSessionLabels } };
}

/**
 * #4450 (move 1a of #4437): the tick's failure events go to `failure-ledger` (`failure-recorders.ts`). #4475: a keyed scope's `main` is recorded too, from the reading `scopeTick` already holds
 * (`keyedTrunkReds`, one per scope, each with the repository it is of: `red` is `undefined` for a scope with no code repository or a `main` that could not be read, `null` for a green one) -- no second ask of GitHub.
 * @param seams the tick's failure readings
 * @param seams.trunkRed the primary's `main`, as `readTrunkRed` read it
 * @param seams.prs the open pull requests, for the owner of each failure
 * @param seams.keyedTrunkReds each keyed scope's `main` and the repository it is of
 * @param seams.stateDir the directory the failure ledger is kept in
 * @param seams.now the clock the ledger's entries are stamped with
 */
export function recordTickFailures({ trunkRed, prs, keyedTrunkReds = [], stateDir = REVIEWER_STATE_DIR, now = Date.now() }: { trunkRed: ReturnType<typeof readTrunkRed>; prs: any[]; keyedTrunkReds?: { repo: string | undefined; red: ReturnType<typeof readScopeTrunkRed>; }[]; stateDir?: string; now?: number; }): void {
  recordFailuresOf({ trunkRed, keyedTrunkReds, prs, stateDir, now, ownerOf: ownerOfPr, homeRepo: REPO });
}

/**
 * Whether a scope's own `main` is red, as `readTrunkRed` says it -- `undefined` for a scope with no code repository, which has no `main` to ask.
 * @param scope the declared project whose `main` is read
 * @param [run] the runner the read goes through, when a test hands one
 */
export function readScopeTrunkRed(scope: Scope, run?: (args: string[]) => string) {
  return scope.code === null ? undefined : readTrunkRed(run, trunkOfCodeRepository(scope.key, scope.code.repo));
}

/**
 * What a scope with NO tracker of its own reads from a tracker: nothing, in the shapes an empty tracker returns. `inRepo(undefined)` means the
 * AMBIENT repository, which is the primary's, so asking would hand the primary's closed rows to a scope that has no such rows, and each would
 * come back as an `answer-owed` order naming a repository where the row does not exist (#3493).
 */
const NO_TRACKER_READINGS = { claimedComments: [], epics: [], closedRows: [], closings: null, chairmanRows: undefined };

/**
 * Every NON-PRIMARY scope, ticked from lanes already read. Each is told the pull requests of every OTHER declared code repository -- the
 * primary's (`primaryPrs`) and its peers' -- for B4 (#3095).
 *
 * @param seams the org's drain state
 * @param seams.drain whether the org is draining, which withholds the START causes
 * @param others every non-primary scope, with the lanes read for it
 * @param primaryPrs the primary's open pull requests
 * @param [home] #4386: the primary tracker's rows, which a scope without a tracker names its pull requests' owners from
 */
export function otherScopeTicks({ drain }: { drain: boolean; }, others: { scope: Scope; read: ReturnType<typeof readLanes>; }[], primaryPrs: any[], home?: HomeRows) {
  const trunkReds = readWithFirstWaveTogether((through) => others.map(({ scope }) => readScopeTrunkRed(scope, through)));
  return others.map(({ scope, read }, at) => scopeTick(scope, { drain }, { ...read, siblingPrs: [...primaryPrs, ...pullRequestsOfOthers(others, scope.key)], home },
    { code: (openPrs, ticked) => codeReadings(openPrs, ticked, trunkReds[at]), tracker: trackerReadings }));
}

/**
 * THE ENUMERATION: what one scope's two lanes answered. `readPrs` and `readOpenRows` (and the Ready, backlog and chairman
 * reads beside them) were the reads that assumed one repository; here each is asked of the scope's own, through `run`, which
 * is handed the repository as a second argument. EACH LANE IS `null` WHEN ITS READ WAS REFUSED and `[]` when the scope has no
 * such repository, so "could not ask" and "nothing there" never share a value (#1286), and a refusal in one scope
 * is visible beside another scope's answer instead of taking it down.
 * @param scope the declared project whose lanes are read
 * @param [run] the runner `gh` is called through, the real one unless a test hands another
 */
export function readLanes(scope: Scope, run: (args: string[], repo?: string) => string = defaultRun) {
  const codeRepo = aimOf(scope, scope.code);
  const trackerRepo = aimOf(scope, scope.tracker);
  const aimed = (repo: string | undefined): (args: string[]) => string => standingFor(run, (args: string[]) => run(args, repo));
  const conditional = (repo: string | undefined) => (isGhRun(run) ? conditionalFor(repo) : null);
  const lane = (part: ScopeRepository | null, read: (run: (args: string[]) => string) => any[] | null) => (part === null ? [] : tagged(read(aimed(aimOf(scope, part))), scope.key, aimOf(scope, part)));
  return {
    prs: lane(scope.code, (aim) => readPrs(aim, conditional(codeRepo))),
    readyRows: lane(scope.tracker, (aim) => readReadyRows(aim)),
    promotableRows: lane(scope.tracker, (aim) => readPromotableRows(aim)),
    chairmanBlocked: lane(scope.tracker, (aim) => readChairmanBlocked(aim)),
    openRows: lane(scope.tracker, (aim) => readOpenRows(aim, conditional(trackerRepo))),
    codeRepo, trackerRepo,
  };
}

/**
 * #3095: THE OPEN PULL REQUESTS OF EVERY DECLARED CODE REPOSITORY BUT ONE -- the one `skip` names (the primary's own, `undefined`, or a
 * scope's key) -- each tagged with the repository it came from. B4 at the claim compares a row with ALL of them (`lookupOpenPrFiles`, #2617),
 * so a gate that compares with fewer offers every tick what the claim refuses every tick. A lane that could not be read contributes nothing:
 * THE GATE FAILS OPEN and the claim stays the authority, and `scopeTick`'s `refused` names the repository (`unreadLanes`).
 *  @param others every declared code repository's scope beside the skipped one, with the lanes read for it
 *  @param [skip] the key of the scope whose own list is not a sibling
 */
export function pullRequestsOfOthers(others: { scope: Scope; read: ReturnType<typeof readLanes>; }[], skip?: string): any[] {
  return others.filter(({ scope }) => scope.key !== skip).flatMap(({ read }) => read.prs ?? []);
}

/**
 * The reads about a scope's PULL REQUESTS that are made per tick beyond the list itself, and about its `main` (#3079). Run inside `inRepo` for the code repository.
 * `trunkRed` is `undefined` for a scope with no code repository or a `main` that could not be read, and `null` for a green one: neither emits an order, but only a `null` ends a standing red in the failure ledger (agent-org#674).
 *   @param openPrs the scope's open pull requests
 *   @param scope the scope whose pull requests and `main` are read
 *   @param [trunkRed] the scope's `main`, when the caller has already asked
 */
function codeReadings(openPrs: any[], scope: Scope, trunkRed: ReturnType<typeof readScopeTrunkRed> = readScopeTrunkRed(scope)) {
  const required = requiredWhenNeeded(openPrs);
  const split = readArmingOf(openPrs, required);
  return { prs: withStaleRefusals(withVerifyStamps(withEjections(withEvidenceLabelAges(withPatchIds(withCheckMarkers(openPrs, defaultRun, required), defaultRun, required)), split?.ejections), { checkout: verifyCheckoutOf(scope.key) }), required), required, baseTip: baseTipWhenRed(openPrs),
    unarmed: split === null ? null : split.unarmed,
    trunkRed };
}

/**
 * #3019: STAMP `ejection` ON THE PULL REQUESTS THE QUEUE EJECTED, so `stallReasonOf` -- which reads only the pull request --
 * can classify them. Absent is not `null`: a pull request nobody read stays unstamped and is never accused.
 * @param prs the pull requests as read
 * @param ejections the ejections the queue made, by pull request number, when they were read
 */
export function withEjections(prs: any[], ejections: Map<number, unknown> | undefined) {
  if (!ejections || ejections.size === 0) return prs;
  return prs.map((pr) => (ejections.has(Number(pr?.number)) ? { ...pr, ejection: ejections.get(Number(pr.number)) } : pr));
}

/**
 * The orders and readings of ONE NON-PRIMARY SCOPE, made from its own lanes. The primary project's tick is `main`'s own, and
 * stays where it is, so one declared project makes the calls it made before and the orders it made before.
 *
 * WHAT IT DOES NOT ASK, and why (each is the primary project's, or a later row's): the local git reads (`rowBranches`, claim
 * stalls) look at THIS checkout and its worktrees; `hostDrift`, the disk and the reviewer's credentials are
 * facts about the host; the scope's OWN `main` is asked (`codeReadings`' `trunkRed`, #3079) and the primary's is not; and Project-1 membership names a board, which 3d and 3f make a
 * declaration's. Each is passed as `undefined`, which `decide` reads as "not asked", so nothing here invents a reading.
 * The tracker readings are tagged here, not inside them: a row or epic with no key would otherwise read as the primary's.
 *
 * @param scope the declared project being ticked, from its own lanes
 * @param seams the org's drain state, bundled so it does not join the positional parameters
 * @param seams.drain whether the org is draining, which withholds the START causes from the orders
 * @param [read] the lanes, when the caller has already asked. #3095: `siblingPrs` are the open pull requests of the OTHER declared code repositories (already read, so the comparison costs no call), which B4 compares a row with too. #4386: `home` is the PRIMARY tracker's open rows and repository, which a scope with NO tracker of its own (agent-org's) takes its pull requests' owners from
 * @param [readings] the per-tick reads beyond the lanes; a test hands stubs, so no `gh` is spawned
 * @param readings.code the code-lane reading (`codeReadings`), or a test's stub
 * @param readings.tracker the tracker-lane reading (`trackerReadings`), or a test's stub
 * @param [identities] who the org declares, when the caller already has them; omitted reads the host
 * @param asked the machinery flag's reading, when a caller already has one
 * @param [asked.ownerlessAsk] the reading of `OWNERLESS_ASK_FLAG` (`prs.ownerlessAsk`), handed on to `decide`
 * @returns `defects`: the pull requests the ladder could not own though they name a live claimant; `trunkRed`: the scope's `main` as read, for the failure ledger (#4475), and `repo`: the code repository it is the `main` of (agent-org#674: a green reading carries no repository of its own, and the ledger ends a standing red by it)
 */
export function scopeTick(scope: Scope, { drain }: { drain: boolean; }, read: ReturnType<typeof readLanes> & { siblingPrs?: any[]; home?: HomeRows; } = readLanes(scope), readings: { code: typeof codeReadings; tracker: (lists: { allOpen: any[]; rows: any[]; }) => Omit<ReturnType<typeof trackerReadings>, "chairmanRows"> & { chairmanRows?: Set<number>; }; } = { code: codeReadings, tracker: trackerReadings }, identities?: DeclaredIdentities, { ownerlessAsk }: { ownerlessAsk?: boolean; } = {}): { orders: any[]; blocked: any[]; refused: string[]; defects: ResolverDefect[]; trunkRed: ReturnType<typeof readScopeTrunkRed>; repo: string | undefined; } {
  const { prs, readyRows, promotableRows, chairmanBlocked, openRows } = read;
  const openPrs = prs ?? [];
  const rows = readyRows ?? [];
  const allOpen = openRows ?? [];
  const code = inRepo(read.codeRepo, () => readings.code(openPrs, scope));
  const tracker = scope.tracker === null ? NO_TRACKER_READINGS : inRepo(read.trackerRepo, () => readings.tracker({ allOpen, rows }));
  const prFiles = comparablePrFiles([...openPrs, ...(read.siblingPrs ?? [])], { trackerRepo: scope.tracker?.repo });
  const mark = (list: any[] | null) => tagged(list, scope.key, read.trackerRepo) ?? [];
  const owned = ownedPrsOf(scope, code.prs, { own: allOpen, home: read.home });
  const orders = decide({ prs: owned.prs, readyRows: rows, promotableRows: promotableRows ?? [],
    chairmanBlocked: chairmanBlocked ?? [], prFiles, drain, required: code.required, baseTip: code.baseTip,
    epics: mark(tracker.epics), answerOwed: rowsOwingAnswers({ openRows: allOpen, openPrs, closedRows: mark(tracker.closedRows) }),
    openRows: allOpen, claimedComments: tracker.claimedComments, unarmed: code.unarmed, closings: tracker.closings, trunkRed: code.trunkRed,
    offerHierarchy: tracker.chairmanRows === undefined ? undefined : { chairmanRows: tracker.chairmanRows },
    key: scope.key, repo: scopeRepoOf(scope), identities, ownerlessAsk });
  return { orders: orders.map((order) => ({ ...order, prompt: `${order.prompt}${repositoryNote(scope)}` })),
    blocked: partitionUnclaimed(rows, prFiles, { rowBranches: null, openRows: allOpen }).blocked, refused: refusedListings({ prs, readyRows, scope }), defects: owned.defects, trunkRed: code.trunkRed, repo: scope.code?.repo };
}

/**
 * The lane listings `scopeTick` could not read, named for the refusal report: the pull-request list of the
 * scope's code repository and the Ready rows of its tracker repository, each only when that read was
 * refused (`null`).
 *
 * @param lanes the scope's lanes as read
 * @param lanes.prs the scope's open pull requests, or `null` for a refused read
 * @param lanes.readyRows the scope's Ready rows, or `null` for a refused read
 * @param lanes.scope the scope whose repositories are named
 * @returns one line per refused listing
 */
function refusedListings({ prs, readyRows, scope }: { prs: any[] | null; readyRows: any[] | null; scope: Scope; }): string[] {
  return [
    ...(prs === null ? [`the pull-request list of ${scope.code?.repo}`] : []),
    ...(readyRows === null ? [`the Ready rows of ${scope.tracker?.repo}`] : []),
  ];
}

/**
 * The repository `decide` is told the scope's readings under: its code repository, else its tracker's
 * (#4386: a scope with no tracker of its own still has pull requests to route).
 *
 * @param scope the declared project being ticked
 * @returns the code repository's name, or the tracker's when there is no code repository
 */
function scopeRepoOf(scope: Scope): string | undefined {
  return scope.code?.repo ?? scope.tracker?.repo;
}

/**
 * #4386: THE OWNER OF EACH PULL REQUEST OF A NON-PRIMARY SCOPE, by the ladder the primary's use -- the scope's own label, the row it names
 * (GitHub's resolution or a `Closes`/`Row:` line written `<owner/repo>#<n>`), then the row its branch number names. Before this `codeReadings`
 * never ran it, so every atomaut pull request ended at `ceo` ("NOBODY COULD BE NAMED") however plainly its branch named a live worker.
 *
 * THE ROWS ARE THE SCOPE'S OWN TRACKER'S when it declares one, else the primary's (`home`). With neither, the pull requests are returned as they were:
 * nothing is invented from rows nobody read. `defects` are the pull requests that still ended at `ceo` while naming a live claimant.
 * @param scope the declared project whose pull requests are owned
 * @param prs the scope's open pull requests, as read
 * @param seams the rows the owners are looked up in
 * @param seams.own the scope's own open rows
 * @param seams.home the primary's rows, when the scope has no tracker of its own
 */
function ownedPrsOf(scope: Scope, prs: any[], { own, home }: { own: any[]; home?: HomeRows }): { prs: any[]; defects: ResolverDefect[] } {
  const rows = scope.tracker === null ? home : { rows: own, repo: scope.tracker.repo, io: home?.io };
  if (rows === undefined) return { prs, defects: [] };
  const owned = withWaitingEdges(withScopedPrOwners(prs, rows.rows, { rowsRepo: rows.repo, io: rows.io }), rows.rows, { rowsRepo: rows.repo, dir: REVIEWER_STATE_DIR });
  return { prs: owned, defects: resolverDefectsOf(owned, rows.rows, rows.repo) };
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
export function decide({ prs, readyRows, promotableRows = [], chairmanBlocked = [], prFiles = [],
  drain = false, required = null, epics = [], answerOwed = [], openRows = [], unarmed = null,
  claimedComments = [], rowBranches, branchPrs, hostDrift, primaryDrift, closings, claimFacts, trunkRed, baseTip, claimStalls, offBoard, key, repo, callCountSignals, bareAnswerLabels, labJobs, claimRefusals, nowMs, recheck, rowReviewSkill, prOwnerRouting, ownerlessAsk, outsideSessionPr, sameHeadRefail, answerGiven, engineerStarts, projectDeclaration, shareLog, shareMemory, offerHierarchy, waitFacts, identities, primaryPaced = false }: {
        prs: any[]; readyRows: any[]; promotableRows?: any[]; chairmanBlocked?: any[]; nowMs?: number; recheck?: boolean; rowReviewSkill?: boolean; prOwnerRouting?: boolean; ownerlessAsk?: boolean; outsideSessionPr?: boolean; sameHeadRefail?: boolean;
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
        claimStalls?: import("../../claims/claim-stall.ts").StallOrder[]; offBoard?: BoardFacts[] | null;
        callCountSignals?: { row: number; session: string; calls: number; }[];
        bareAnswerLabels?: ReturnType<typeof bareAnswerLabelOrders>; answerGiven?: ReturnType<typeof answerGivenOrders>;
        labJobs?: NonNullable<ReturnType<typeof import("../lab-job-orders.ts").recordOf>>[] | null;
        claimRefusals?: Record<string, { reason: string; ticks: number; }>;
        engineerStarts?: { at: number; kind: string; }[]; projectDeclaration?: Parameters<typeof productRegionsOf>[0]; shareLog?: (line: string) => void; shareMemory?: { stateDir: string; now?: number; };
        offerHierarchy?: OfferHierarchy;
        waitFacts?: import("../../wait-condition.ts").WaitFacts | null;
        identities?: DeclaredIdentities;
    }): {
    session: string; cause: string; subject: string; discriminator: string;
    prompt: string; causeKey: string;
}[] {
  const { ownerRouting, wakes, asks } = routingReads({ prs, required, nowMs, identities, prOwnerRouting, ownerlessAsk, outsideSessionPr });
  const orders = [...trunkRedOrders(trunkRed), ...primaryStaleOrders(primaryDrift), ...answerOrders(answerOwed)];
  orders.push(...claimedRowAmendedOrders(openRows, claimedComments));
  orders.push(...blockerClearedOrders(openRows, todayIso(), Date.now(), { openPrs: prs, closings, claimFacts }));
  orders.push(...stallOrdersOrNone(claimStalls), ...bareAnswerOrdersOrNone(bareAnswerLabels), ...answerGivenOrdersOrNone(answerGiven), ...labJobFinishedOrders(openRows, labJobs, Date.now()));

  orders.push(...perPullRequestOrders(prs, required, baseTip, { nowMs, recheck: recheckFlagOn({ asked: recheck }), rowReviewSkill: rowReviewSkillFlagOn({ asked: rowReviewSkill }), sameHeadRefail: sameHeadRefailFlagOn({ asked: sameHeadRefail }), identities }), ...closesUnresolvedOrders(prs));
  const { offerable, blocked, yielding } = partitionUnclaimed(readyRows, prFiles, { rowBranches, branchPrs, openRows, chairmanRows: chairmanRowsOf(offerHierarchy), waitFacts });
  orders.push(...rowBranchOrders(readyRows, rowBranches, prs, branchPrs), ...incompleteRowOrders(readyRows));
  orders.push(...rowOfferOrders({ offerable, offerHierarchy, engineerStarts, projectDeclaration, shareLog, shareMemory, primaryPaced, rowBranches, branchPrs, claimRefusals }));
  orders.push(...hierarchyOrders(offerHierarchy, { yielding, openRows, prs }));

  orders.push(...unclaimedClearedOrdersOf({ openRows, closings, primaryDrift }));

  const poolPromotable = promotableRows.filter((r) => ownerOf(r) === null);
  const shelf = emptyShelfOrder({ offerable, blocked, promotable: poolPromotable.length, key });
  if (shelf) orders.push(shelf);

  orders.push(...laneBacklogOrders(promotableRows, readyRows), ...agedBacklogOrders(promotableRows));


  orders.push(...epicOrders(epics, readyRows));
  orders.push(...finishedEpicOrders(epics));
  orders.push(...blockedReferentOrders(openRows, readyRows), ...rowCallCountOrders(callCountSignals));
  orders.push(...fleetBatchOrders(openRows));

  orders.push(...greenUnarmedOrdersOf({ unarmed, key, repo }));

  orders.push(...reviewBlockedAfterRouting({ prs, required, identities, ownerRouting }));
  orders.push(...stalledPrOrders(prs, { required, reasons: STALL_REASONS_WITHOUT_A_CAUSE, nowMs }));
  orders.push(...pipelineCodeownerReviewOrders(pipelineCodeownerReviewMissing(prs, prFiles)));

  orders.push(...hostDriftOrders(hostDrift), ...rowOffBoardOrders(offBoard));

  orders.push(...chairmanOrders(chairmanBlocked, nowMs), ...chairmanAnsweredOrders(chairmanBlocked));


  const routed = routedOrdersOf({ orders, ownerRouting, prs, identities, asks, wakes });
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

/**
 * The agent host's drift, or `null` when the read could not be made -- #2174.
 *
 * SPAWNED, NOT IMPORTED, AND THE CHOICE IS MEASURED RATHER THAN STYLISTIC. The row offered three routes:
 * import `hostUnitDrift`, split it into a leaf module, or spawn `host:check`. A direct import is free at
 * LOAD -- `host-units.ts` adds one file to a closure of 21, and 39.3ms against the gate's own 39.4ms,
 * five runs each -- so the row's constraint 1, which feared the import WEIGHT, is satisfied by it and
 * would have ended the question.
 *
 * WHAT THE WEIGHT MEASUREMENT MISSES IS THE CAPABILITY CLOSURE, and that is what decided this.
 * `host-units.ts` calls `git log --all` (`addedOnSomeRef`), so importing it here puts a `history`
 * requirement into `work-gate.ts` -- and this file is reached by `row-claim/runner-rule.ts`, which most
 * of the packaging suite imports. MEASURED with `deriveClosureRequirements` over
 * `packages/lab/src/packaging/*.test.ts`, at `518de0e32` and again with the import added: **4 files
 * derive a `history` requirement, and 28 do with it.** Twenty-four test files that will never call this
 * code would owe a `History: full` declaration, paid by whoever next opens a PR whose Acceptance happens
 * to name one of them. A process boundary costs one node startup per tick and leaves the closure at 4.
 *
 * AND IT BUYS A PROPERTY THE IMPORT CANNOT. The session this cause wakes is told to run
 * `pnpm run host:check`; this spawns THE SAME FILE IN THE SAME TREE, so the gate and the human can never
 * disagree about what drifted. Two readers of one question is the defect this repository keeps
 * re-finding one level up, and here there is exactly one.
 *
 * `null` FOR EVERY UNREADABLE CASE AND NEVER `[]`, which is `readPrs`'s rule for its reason: a spawn
 * that failed, a non-zero exit, unparseable output and `asked: false` are all "not asked", while `[]` is
 * a host that was looked at and is correct. Both produce silence here and they are NOT the same claim --
 * `hostDriftOrders` keeps them apart, and `driftReport` keeps them apart for the CLI's reader.
 */
/**
 * agent-org#1187: `RECHECK_FLAG` (`holds.recheck`), READ WHERE THE ORDERS ARE DECIDED. It is a machinery flag, so its switch is `machinery:flag`, which writes the canary state and not a
 * declaration, and `perPullRequestOrders` passed nothing to `sharedFileOrders`: the re-check shipped OFF with nothing able to turn it on (#1165). Read HERE, in `decide`, because the
 * primary tick and every other scope's tick (`scopeTick`) both end in `decide`, so one read covers both and neither call site can be the one that forgot.
 * @param [asked] the reading a caller already has; a test or a replay passes it so the answer does not move with the host's state directory
 * @param [asked.asked] the flag's reading itself, when the caller already has one
 * @param [read] the flag's state; absent, unreadable or malformed is OFF (`readReenqueueState`). Its line about an unreadable file names `queue.reenqueueEjected`, which the
 *   gate's own read of the same file already said once this tick, so it is dropped here rather than repeated per scope under another flag's name.
 */
export function recheckFlagOn({ asked }: { asked?: boolean; } = {}, read: () => CanaryState = () => readReenqueueState(REVIEWER_STATE_DIR, () => undefined)): boolean {
  return asked ?? machineryFlagOn(read(), RECHECK_FLAG);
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
 * @param scope the declared project the order belongs to
 */
function repositoryNote(scope: Scope) {
  const repos = [scope.code && `code \`${scope.code.repo}\``, scope.tracker && `rows \`${scope.tracker.repo}\``].filter(Boolean).join(", ");
  return `\n\nREPOSITORY \`${scope.key}\` (${repos}). A number in this order belongs to THAT repository, not the primary's: put `
    + "`--repo <owner/name>` on every `gh` command that names one, and read its name as `<key>#<n>`.";
}

/**
 * Every lane this tick could not read, named -- the primary's own two and each other scope's. A refusal in one repository is
 * REPORTED beside the orders the others produced and never drops them (#2618).
 * @param input the primary's two lanes and each other scope's refusals
 * @param input.prs the open pull requests, or `null` for a refused read
 * @param input.readyRows the Ready rows, or `null` for a refused read
 * @param input.others each other scope's refused listings
 */
export function unreadLanes({ prs, readyRows, others }: { prs: any[] | null; readyRows: any[] | null; others: { refused: string[]; }[]; }): string[] {
  return [...(prs === null ? ["the pull-request list"] : []), ...(readyRows === null ? ["the Ready rows"] : []),
    ...others.flatMap((tick) => tick.refused)];
}

/**
 * TWO, chosen and not measured, and deliberately no higher. `deliver`'s own shared-resource shape
 * (#2256) put ELEVEN causes at the cap over ONE session's unavailability -- the session was the only
 * thing all eleven had in common, and nothing waited for a third before treating it as one outage. A bar
 * set any higher here would miss the same shape for this shared resource.
 */
export const SHARED_OUTAGE_READS = 2;

/**
 * Mark every order this tick emits with `outageNow` when this tick's own reads carry the shared-outage
 * shape (`sharedReadOutage`) -- ONE fact, attached beside every order, so `wake.ts`'s `deliver` can tell
 * several causes reaching `MAX_DELIVERIES` in the SAME run for ONE shared reason apart from N causes each
 * independently and truly stuck (#2685). Untouched when there is no outage, so an ordinary order stays
 * byte-identical to what it always was.
 * @param orders the orders this tick emits
 * @param opts the tick's outage reading
 * @param opts.outage whether this tick's own reads carry the shared-outage shape
 */
export function markOutageReads(orders: any[], { outage }: { outage: boolean; }): any[] {
  return outage ? orders.map((order) => ({ ...order, outageNow: true })) : orders;
}

/**
 * THIS TICK'S OWN SHARED-OUTAGE READING (#2685): every read whose refusal is distinguishable from "found
 * nothing", from the primary scope and every other declared one (`others`' own `refused` already counts
 * each of ITS unread lanes by name, the same way `unreadLanes` reports them). A primary the pacing skipped has null tracker lanes by design, which is not a refusal.
 * @param input the tick's reads, the other scopes' refusals, and whether the primary was read
 * @param input.prs the open pull requests, or `null` for a refused read
 * @param input.readyRows the Ready rows, or `null` for a refused read
 * @param input.promotableRows the backlog rows, or `null` for a refused read
 * @param input.chairmanBlocked the rows waiting on the chairman, or `null` for a refused read
 * @param input.openRows every open row, or `null` for a refused read
 * @param input.claimedComments the comments on the claimed rows, or `null` for a refused read
 * @param input.offBoard each open row's Project 1 membership, or `null` for a refused read
 * @param input.others each other scope's refused listings
 * @param input.primaryRead whether the primary's tracker lanes were read this tick
 */
export function outageThisTick({ prs, readyRows, promotableRows, chairmanBlocked, openRows, claimedComments, offBoard, others, primaryRead = true }: {
        prs: any[] | null; readyRows: any[] | null; promotableRows: any[] | null; chairmanBlocked: any[] | null;
        openRows: any[] | null; claimedComments: any[] | null; offBoard: any[] | null; others: { refused: string[]; }[]; primaryRead?: boolean;
    }): boolean {
  const primaryLanes = primaryRead ? [promotableRows, chairmanBlocked, openRows] : [];
  return sharedReadOutage(refusedReadCount([prs, readyRows, ...primaryLanes, claimedComments, offBoard])
    + others.reduce((n, tick) => n + tick.refused.length, 0));
}

/**
 * Did GitHub itself refuse THIS TICK's reads -- as opposed to one lane's own trouble? Neither `outageOf`
 * (a causeKey's own addressed SESSION being unavailable, #2256) nor #2031's pool-exhaustion guard asks
 * this: both ask about a SESSION or a POOL, never about the reads a tick itself just made.
 * @param refusedCount how many of this tick's reads GitHub refused
 */
export function sharedReadOutage(refusedCount: number): boolean {
  return refusedCount >= SHARED_OUTAGE_READS;
}

/**
 * How many of THIS TICK's OWN reads GitHub refused. `readPrs`, `readReadyRows`, `readPromotableRows`,
 * `readChairmanBlocked`, `readOpenRows`, the claimed-row comments and the board read each make their OWN
 * call, sharing no socket and no endpoint with the others -- so one going quiet is that endpoint's own
 * trouble, needing no shared story. Counted here rather than asked per read, because the question this
 * answers is not "was THIS read refused" (every read already fails open at its own site: `promotableRows
 * ?? []`, `offBoard`'s "emits nothing") but "how many were, in the SAME tick" (#2685).
 * @param reads each of the tick's reads, where `null` is a refused read
 */
export function refusedReadCount(reads: (any[] | null)[]): number {
  return reads.filter((read) => read === null).length;
}

/**
 * SAY WHICH LANES WENT UNREAD AND END THE TICK `PARTIAL` -- the orders already printed stay real, and none is dropped.
 *
 * `refused` and `paced` are the split `tickLanes` holds (agent-org#1414). A tick whose every unread lane was SKIPPED BY DESIGN (`paced`) says so and exits `PACED`,
 * because "could not read" about a lane nobody asked is a fault that never clears; one refused lane keeps the `PARTIAL` wording and code, whatever else was paced.
 * @param lanes the lanes unread: `refused` could not be read, `paced` was skipped by pacing
 * @param lanes.refused the lanes whose read was refused
 * @param lanes.paced the lanes pacing skipped
 * @param delivered how many orders were printed above
 */
export function exitPartial({ refused, paced }: { refused: string[]; paced: string[]; }, delivered: number): never {
  const unread = [...refused, ...paced];
  const lanes = `${unread.length === 1 ? "that lane was" : "those lanes were"} NOT examined and may hold work.`;
  if (refused.length === 0) {
    process.stderr.write(`PARTIAL: ${paced.length} lane(s) skipped by pacing, none refused: ${paced.join(" and ")}. The ${delivered} order(s) above are real; ${lanes}\n`);
    process.exit(EXIT.PACED);
  }
  process.stderr.write(`PARTIAL: could not read ${unread.join(" and ")}. The ${delivered} order(s) above are real; ${lanes}\n`);
  process.exit(EXIT.PARTIAL);
}

/**
 * #4064: PROMOTE THE CLEARED ROWS THEIR FILERS DECLARED `Ready-when-unblocked: yes`, in place, and hand the same list back. `unclaimedClearings` is the population the `unclaimed-blocker-cleared`
 * order asks about, so the two cannot disagree on "cleared"; a promoted row leaves it because its tick object now carries `ready`. Writes nothing for a row without the line.
 * @param rows the open rows, the cleared ones among them promoted in place
 */
export function promotedWhenUnblocked(rows: any[]): any[] {
  const now = Date.now();
  const clearings = unclaimedClearings(rows, todayIso(), now).filter(({ row }) => declaresReadyWhenUnblocked(row.body));
  if (clearings.length > 0) reportReadyWhenUnblocked(promoteReadyWhenUnblocked({ clearings, notStartable: NOT_STARTABLE, now }, githubReadyIo(defaultRun)), (line) => process.stderr.write(line));
  return rows;
}

/** agent-org#488: where the switch for `settleUnarmedPrs` is read; `off` restores the order as it was. */
export const GREEN_UNARMED_SWITCH_ENV = "A11IGN_PR_GREEN_UNARMED_BY_GATE";

/**
 * The arming port of the repository `scope` names. `armMerge` runs `arm-pr`'s own command (`runArmPr`, which is what the order has always told a manager to run:
 * the hold, authorship, ejection and blocker checks and the session label are all its) with the gate's `defaultRun`, so the identity and the call census are the
 * gate's. `runArmPr` reports an exit code, and an exit code is not "armed" (#1022), so a zero is READ BACK from the pull request's own state. Anything but a zero throws
 * with the command's own last line. `postDecision` is the ticket adapter's: a pull request is an item of the tracker whose comment endpoint is the issue's.
 */
const armingPortOf = (scope: string): ArmingPort => {
  const tickets = githubTicketAdapter({ run: defaultRun, scope });
  return {
    postDecision: (ref, decision) => tickets.postDecision(ref, decision),
    armMerge(ref: ChangeRef) {
      const [repo, number] = ref.id.split("#");
      const said: string[] = [];
      const code = runArmPr({ argv: [`--pr=${number}`, `--repo=${repo}`], env: {}, run: defaultRun, sleep: () => "ok", log: (line) => said.push(line), error: (line) => said.push(line) });
      if (code !== ARM_EXIT.DONE) throw new Error(`arm-pr exited ${code}: ${said.filter((line) => line.trim() !== "").at(-1) ?? "it said nothing"}`);
      return armedAlready({ number, repo, run: defaultRun, error: () => {} }) !== null;
    },
  };
};

/**
 * agent-org#488: THE ARMING READ OF ONE TICK, ITS EJECTIONS AND WHAT THE GATE DID ABOUT THE UNARMED ONES -- `readEjections(readUnarmed(...))` as it was, with
 * `settleUnarmedPrs` between that and the order. `null` is a refused read, as before. The revert is the `unarmed:` line below.
 * The outside arming runs first and what it arms leaves the unarmed list, and it is off unless `outside.arm` is set in the project's decisions.json. The outside refusals run as a shadow that records beside the job and acts on nothing. An ejection that was not the pull request's own is armed here, so no owner is woken for it.
 * @param openPrs the scope's open pull requests
 * @param required the checks that can block a merge, or `null` for "could not be read"
 * @param seams the scope, the runner, the ports and the clock the read is made with
 * @param seams.scope the repository the pull requests belong to, `repoNow()` by default
 * @param seams.run the runner the reads go through, `gh` by default
 * @param seams.portFor the arming port of one repository, by `owner/name`
 * @param seams.env the tick's environment, which holds the arming switches
 * @param seams.log where a line about arming is said, stderr by default
 * @param seams.state the re-enqueue state the ejections are read against
 * @param seams.now the clock the requeue is made at
 * @param seams.refusals the seams of the shadow pass, for a test that runs the tick's own chain; the tick passes none
 */
export function readArmingOf(openPrs: any[], required: string[] | null, { scope = repoNow(), run = defaultRun, portFor = armingPortOf, env = process.env, log, state, now = Date.now(), refusals = {} }: {
  scope?: string; run?: (args: string[]) => string; portFor?: (scope: string) => ArmingPort; env?: Record<string, string | undefined>; log?: (line: string) => void; state?: CanaryState; now?: number;
  refusals?: Partial<Parameters<typeof settleOutsideRefusals>[1]>;
} = {}) {
  const say = log ?? ((line: string) => process.stderr.write(line));
  settleOutsideArm(openPrs, { scope, run, log: say });
  settleOutsideRefusals(openPrs, { scope, run, log: say, stateDir: REVIEWER_STATE_DIR, ...refusals });
  const armed = armedReadingOf(openPrs, required, run);
  if (armed === null) return null;
  const requeued = requeueEjected(armed.split.ejections, { prs: openPrs, scope, run, portFor, state: state ?? readReenqueueState(), now, log: say, evidence: armed.split.evidence });
  const gated = gateUnarmedOnAcceptance(armed.split.unarmed, { openPrs, scope, env, ...logSeam(log) });
  const settled = settleUnarmedPrs(gated.armable, { armed: armed.reading.armed.length, of: armed.candidates.length, portFor, scope, env, ...logSeam(log) });
  const unarmed = gated.withheld.length === 0 ? settled : withWithheld(settled, gated.withheld, { armed: armed.reading.armed.length, of: armed.candidates.length });
  return { unarmed, ejections: requeued.remaining, stranded: requeued.stranded, networkNotRequeued: requeued.networkNotRequeued };
}

/**
 * The candidates, the arming read and the ejection split of one tick, or `null` when either read was
 * refused. The candidates are what `shouldBeMerging` says could merge, the read is `readArming`'s answer
 * for them, and the split is `readEjections`'s answer for the unarmed ones.
 *
 * @param openPrs the scope's open pull requests
 * @param required the checks that can block a merge, or null for "could not be read"
 * @param run the gate's runner
 * @returns the three readings, or `null` for a refused read
 */
function armedReadingOf(openPrs: any[], required: string[] | null, run: (args: string[]) => string): { candidates: number[]; reading: NonNullable<ReturnType<typeof readArming>>; split: NonNullable<ReturnType<typeof readEjections>>; } | null {
  const candidates = shouldBeMerging(openPrs, required);
  const reading = readArming(candidates, run);
  const split = readEjections(reading === null ? null : reading.unarmed, run);
  if (reading === null || split === null) return null;
  return { candidates, reading, split };
}

/**
 * The log seam the arming settles take: present only when a caller said where to log, so the settle's own
 * `log === undefined` reading does not fire and stderr stays the default.
 *
 * @param log where a line about arming is said, when a caller named one
 * @returns the seam to spread into the settle's options
 */
function logSeam(log: ((line: string) => void) | undefined): { log?: (line: string) => void; } {
  return log === undefined ? {} : { log };
}

/**
 * agent-org#1502: the unarmed list `settleUnarmedPrs` returned, with the ones acceptance withheld added back as `withheld` so the order names them.
 * @param settled the unarmed list `settleUnarmedPrs` returned, or its facts
 * @param withheld the pull requests acceptance withheld, with why
 * @param counts how many candidates were armed, and how many there were
 * @param counts.armed how many candidates the read says ARE armed now
 * @param counts.of how many candidates there were
 */
function withWithheld(settled: number[] | UnarmedFacts, withheld: { number: number; why: string; }[], counts: { armed: number; of: number; }): UnarmedFacts {
  const facts: UnarmedFacts = Array.isArray(settled) ? { numbers: settled, ...counts } : settled;
  const numbers = [...facts.numbers, ...withheld.map((w) => w.number)].sort((a, b) => a - b);
  return { ...facts, numbers, withheld };
}

/**
 * agent-org#488 (Phase 1 of a11ign/a11ign#4505): A LONE UNARMED PULL REQUEST IS ARMED BY THE GATE, AND A MANAGER IS WOKEN ONLY WHEN EVERY CANDIDATE IS UNARMED.
 *
 * The cause's own declaration says the act is one command and the judgment is the fork between "this pull request missed its arming event" and "the arming
 * credential is refusing, so nothing in the repository can arm anything" (#1969). The fork is a count the gate already holds, and this reads it:
 *
 *  - ONE candidate unarmed, or several unarmed beside at least one that IS armed: the credential works, so the gate arms each unarmed one through the code-host
 *    port (`arm-pr`'s own command, with its hold, authorship, ejection and blocker checks) and records it with one `postDecision` on the pull request. No order.
 *  - SEVERAL candidates unarmed and none armed: the signature of the outage. The gate arms NOTHING and the order goes to the manager with the count in it,
 *    because getting that fork wrong is the failure this cause exists to end.
 *
 * EVERY DOUBT IS A WAKE, as #490 did it. A pull request the gate did not arm (the command refused, held it, found an open blocker, or the read-back says it is not
 * armed) stays in the order, with what the gate saw. The count is of POSITIVELY armed candidates: one the read did not cover is not evidence the credential works.
 *
 * THE SWITCH: `A11IGN_PR_GREEN_UNARMED_BY_GATE=off` in the tick's environment returns the list as it is, with no write and no port asked, and the order is today's.
 * The one-line revert in code is the call site in `readArmingOf`: `unarmed: settleUnarmedPrs(...)` back to `unarmed: split.unarmed`. Live cutover, no shadow phase.
 *
 * @param unarmed the candidates still unarmed once the ejected ones were split out (`readEjections`)
 * @param opts the arming readings and the ports it settles with
 * @param opts.armed how many candidates the read says ARE armed now
 * @param opts.of how many candidates there were
 * @param opts.portFor the arming port of one repository, by `owner/name`: the only way this function reaches the code host or a tracker
 * @param opts.env the tick's environment, which holds the `A11IGN_PR_GREEN_UNARMED_BY_GATE` switch
 * @param opts.log where a line about arming is said, stderr by default
 * @param opts.now the clock the record's `runId` is made from, injected so a test moves time
 * @param opts.scope the repository the pull requests belong to, `repoNow()` by default
 * @returns the facts the order is made from: `unarmed` itself when the switch is off or nothing is unarmed, else the ones the gate did not arm
 */
export function settleUnarmedPrs(unarmed: number[], { armed, of, portFor, env = process.env, log = (line) => process.stderr.write(line), now = Date.now(), scope = repoNow() }: {
  armed: number; of: number; portFor: (scope: string) => ArmingPort; env?: Record<string, string | undefined>; log?: (line: string) => void; now?: number; scope?: string;
}): number[] | UnarmedFacts {
  if (env[GREEN_UNARMED_SWITCH_ENV] === "off" || unarmed.length === 0) return unarmed;
  if (unarmed.length > 1 && armed === 0) return { numbers: unarmed, of, armed };
  const left: number[] = [];
  const tried: { number: number; why: string; }[] = [];
  for (const number of unarmed) {
    const why = armOne(number, scope, portFor, now, log);
    if (why !== null) { left.push(number); tried.push({ number, why }); }
  }
  return left.length === 0 ? [] : { numbers: left, of, armed, tried };
}

/**
 * Arms one pull request through the port and records it; `null` when it is armed, else why it is not (said once, short).
 * The arm runs before the record, so a comment never says a pull request is armed when it is not.
 * @param number the pull request's number
 * @param scope the repository the pull request belongs to
 * @param portFor the arming port of one repository, by `owner/name`
 * @param now the clock the record's `runId` is made from
 * @param log where a line about the arming is said
 */
function armOne(number: number, scope: string, portFor: (scope: string) => ArmingPort, now: number, log: (line: string) => void): string | null {
  const port = portFor(scope);
  try {
    if (!port.armMerge({ host: TRACKER, id: `${scope}#${number}` })) {
      log(`pr-green-unarmed: ran the arming command on #${number} and it is NOT armed -- it stays in the order.\n`);
      return "the arming command ran and the pull request is still not armed (held, blocked on an open row, or refused: its own lines say which)";
    }
  } catch (err) {
    const why = String((err as any)?.message ?? err).split("\n")[0].slice(0, 200);
    log(`pr-green-unarmed: COULD NOT ARM #${number} (${why}) -- it stays in the order.\n`);
    return why;
  }
  let recorded = "";
  try {
    port.postDecision({ tracker: TRACKER, scope, id: number }, { role: "work-gate", runId: `tick-${now}`, kind: "pr-green-unarmed", text:
      "**work-gate, pr-green-unarmed:** this pull request was green on every required check, not held and not armed, while another candidate in the queue was armed or it was the only "
      + "one unarmed, so the arming credential is working. The gate ran `arm-pr` on it and it is armed (agent-org#488). No manager was woken." });
  } catch (err) {
    recorded = `, COULD NOT RECORD IT ON THE PULL REQUEST (${String((err as any)?.message ?? err).split("\n")[0].slice(0, 120)})`;
  }
  log(`pr-green-unarmed: armed #${number}${recorded} -- no order.\n`);
  return null;
}

/** agent-org#1580: the switches of the project this tool serves; absent or unusable is `{}`, which is every flag off. */
const outsideSwitchesOfHome = () => readSwitches(decisionSwitchesPath(HOME_SETTINGS), { diagnostic: printDiagnostic, state: processState, read: readFileSync });

/** agent-org#1502: where the org-side acceptance gate is switched ON. OPT-IN, unlike `GREEN_UNARMED_SWITCH_ENV`: it runs a command the pull request names, on the host. */
export const ACCEPTANCE_GATE_SWITCH_ENV = "A11IGN_PR_ACCEPTANCE_BY_GATE";
/** agent-org#1503: where the org-side TREE-WIDE GUARDS are switched ON. A second, independent switch: it runs the pull request's own test files, on the host. */
export const TREE_WIDE_GUARDS_SWITCH_ENV = "A11IGN_PR_TREE_WIDE_GUARDS_BY_GATE";
/** How many org-side runs (acceptance commands and guard runs together) one tick may RUN; the rest are withheld "deferred" and run on a later tick, so one tick is never the length of a suite times a queue. */
export const MAX_ACCEPTANCE_RUNS_PER_TICK = 2;

/**
 * The a11ign `acceptance` job's verdict on a head (see `namedJobOf`). `null` is read by the shadow as not-compared, never as agreement.
 * @param rollup the head's status checks
 */
export const acceptanceJobOf = (rollup: { name?: string; conclusion?: string | null; }[] | null | undefined): "pass" | "fail" | null => namedJobOf(rollup, "acceptance");

/**
 * agent-org#1502 (ADR 0045 cut c): THE ORG-SIDE VERDICTS GATE ARMING. Of the unarmed candidates, the same-repository `agent/*` ones by a declared
 * identity (`orgSideAcceptanceEligibility`, and ONLY those) get each switched-on family run on the host, in a checkout of the pull request's merge ref, and
 * are armed only on a `pass` of every one AT THEIR CURRENT HEAD; the rest of the unarmed are returned untouched. A verdict is remembered by head (`pass` and
 * `fail`, never `not-run`), so a failing pull request is not re-run every tick and a push is. Two families: the pull request's acceptance command
 * (#1502) and its tree-wide guards (#1503), which are a11ign's `guardSweep` read on the org side.
 *
 * SWITCHES: `A11IGN_PR_ACCEPTANCE_BY_GATE=on` and `A11IGN_PR_TREE_WIDE_GUARDS_BY_GATE=on`, each alone. Both off (the default), `armable` is `unarmed` and
 * nothing is read, checked out or run. The one-line revert in code is the call site in `readArmingOf`.
 *
 * The outside shadows record their verdicts in the log and never block an arming, and the acceptance shadow reuses the verdict the gate remembers by head, so it costs no extra run.
 *
 * @param unarmed the candidates still unarmed
 * @param seams the pull requests, the scope, the environment and the families' readings
 * @param seams.openPrs the scope's open pull requests
 * @param seams.scope the repository the pull requests belong to
 * @param seams.env the tick's environment, which holds the family switches
 * @param seams.declared who the org declares, when the caller already has them
 * @param seams.verdictOf the acceptance family's verdict, when a test hands one
 * @param seams.guardsOf the tree-wide guards' verdict, when a test hands one
 * @param seams.stateDir the directory the remembered verdicts are kept in
 * @param seams.log where a line about the gate is said, stderr by default
 * @param seams.outsideSwitches the project's `decisions.json` switches, read only when something could use them; `outside.guards` on records a shadow guard verdict and arms nothing
 * @returns `armable` for `settleUnarmedPrs`, `withheld` for the order
 */
export function gateUnarmedOnAcceptance(unarmed: number[], { openPrs, scope, env = process.env, declared = declaredIdentities(), verdictOf, guardsOf, stateDir = REVIEWER_STATE_DIR, log = (line: string) => process.stderr.write(line), outsideSwitches = outsideSwitchesOfHome }: {
  openPrs: any[]; scope: string; env?: Record<string, string | undefined>; declared?: DeclaredIdentities; verdictOf?: (pr: any) => OrgSideVerdict;
  outsideSwitches?: () => Readonly<Record<string, unknown>>;
  guardsOf?: (pr: any) => OrgSideVerdict; stateDir?: string; log?: (line: string) => void;
}): { armable: number[]; withheld: { number: number; why: string; }[]; } {
  const acceptanceOn = env[ACCEPTANCE_GATE_SWITCH_ENV] === "on";
  const guardsOn = env[TREE_WIDE_GUARDS_SWITCH_ENV] === "on";
  if (unarmed.length === 0) return { armable: unarmed, withheld: [] };
  const switches = outsideSwitches();
  const shadowGuards = !guardsOn && outsideGuardsOn(switches);
  const shadowAcceptance = !acceptanceOn && outsideAcceptanceOn(switches);
  const shadowOwned = outsideOwnedPathsOn(switches);
  if (everyFamilyOff({ acceptanceOn, guardsOn, shadowGuards, shadowAcceptance, shadowOwned })) return { armable: unarmed, withheld: [] };
  const byDeclaredIdentity = (pr: any) => reviewTrustOf(pr, declared) === INSIDE;
  const file = join(stateDir, "acceptance-verdicts.json");
  const remembered: Record<string, OrgSideVerdict> = readJsonObject(file);
  let ran = 0;
  const repoRoot = env.A11IGN_ACCEPTANCE_REPO_ROOT ?? process.cwd();
  const checkout = () => checkoutPullRequestMerge({ repoRoot, scratch: join(stateDir, "acceptance-checkouts") });
  const keepVerdict = (key: string, verdict: OrgSideVerdict, number: number) => {
    remembered[key] = verdict;
    const written = attempt(() => writeJsonObject(file, remembered));
    if (!written.ok) log(`acceptance-gate: COULD NOT REMEMBER the verdict of #${number} (${String((written.error as any)?.message ?? written.error).split("\n")[0].slice(0, 120)}) -- it is run again.\n`);
  };
  const familyOf = (family: string, deferredWhy: string, produce: (pr: any) => OrgSideVerdict) => (pr: any): OrgSideVerdict => {
    const key = `${scope}#${pr.number}@${pr.headRefOid}${family === "" ? "" : `:${family}`}`;
    const known = remembered[key];
    const knownVerdict = known !== undefined && (known.kind === "pass" || known.kind === "fail");
    if (knownVerdict) return known;
    if (ran >= MAX_ACCEPTANCE_RUNS_PER_TICK) return { kind: "not-run", head: String(pr.headRefOid), lines: [], why: deferredWhy };
    if (allSlotsHeld(env)) return { kind: "not-run", head: String(pr.headRefOid), lines: [], why: "deferred to a later tick (every test suite slot on this host is held)" };
    ran++;
    const verdict = produce(pr);
    if (verdict.kind !== "not-run") keepVerdict(key, verdict, pr.number);
    return verdict;
  };
  const acceptance = verdictOf ?? familyOf("", "acceptance is deferred to a later tick (the per-tick run limit)", (pr) =>
    orgSideAcceptanceVerdict(pr, { byDeclaredIdentity, baseRepo: scope, checkout: checkout(), prepare: installPullRequestCheckout(), release: releasePullRequestCheckout({ repoRoot }) }));
  const guards = guardsOf ?? familyOf("tree-wide-guards", "tree-wide guards are deferred to a later tick (the per-tick run limit)", (pr) =>
    treeWideGuardVerdict(pr, { eligible: (p) => orgSideAcceptanceEligibility(p, { byDeclaredIdentity, baseRepo: scope }), checkout: checkout(), prepare: installPullRequestCheckout(),
      discover: (cwd) => treeWideGuardFilesIn(cwd), run: (files, cwd) => runTreeWideGuards(files, cwd), release: releasePullRequestCheckout({ repoRoot }) }));
  const shadowOf = (pr: any): null => {
    const shadow = shadowGuardsVerdict(pr, { switches, verdictOf: guards, job: guardSweepJobOf(newestPerName(pr?.statusCheckRollup ?? [])) });
    if (shadow.on) log(`outside-guards: SHADOW #${pr.number} ${shadow.verdict.kind} (${shadow.verdict.why}) beside the job's ${shadow.job ?? "unread"}: ${shadow.agreement}; blocks nothing.\n`);
    return null;
  };
  const eligibleOf = (pr: any) => orgSideAcceptanceEligibility(pr, { byDeclaredIdentity, baseRepo: scope });
  const shadowOwnedOf = (pr: any): void => {
    const shadow = shadowOwnedPathsVerdict(pr, { switches, verdictOf: (p) => ownedPathsVerdict(p, { eligible: eligibleOf }), job: ownedPathsJobOf(newestPerName(pr?.statusCheckRollup ?? [])) });
    if (shadow.on) log(`outside-ownedpaths: SHADOW #${pr.number} ${shadow.verdict.kind} (${shadow.verdict.why}) beside the job's ${shadow.job ?? "unread"}: ${shadow.agreement}; blocks nothing.\n`);
  };
  const shadowAcceptanceOf = (pr: any): null => {
    const shadow = shadowAcceptanceVerdict(pr, { switches, job: acceptanceJobOf(newestPerName(pr?.statusCheckRollup ?? [])), verdictOf: acceptance, byDeclaredIdentity, baseRepo: scope,
      checkout: checkout(), prepare: installPullRequestCheckout(), release: releasePullRequestCheckout({ repoRoot }) });
    if (shadow.on) log(`outside-acceptance: SHADOW #${pr.number} ${shadow.verdict.kind} (${shadow.verdict.why}) beside the job's ${shadow.job ?? "unread"}: ${shadow.agreement}; blocks nothing.\n`);
    return null;
  };
  const gated = acceptanceGateOf(unarmed, {
    prOf: (number) => openPrs.find((pr) => Number(pr.number) === number),
    gateOf: (pr) => {
      if (!eligibleOf(pr).eligible) return null;
      if (shadowOwned) shadowOwnedOf(pr);
      if (shadowGuards) shadowOf(pr);
      if (shadowAcceptance) shadowAcceptanceOf(pr);
      return firstRefusalOf([...(acceptanceOn ? [acceptance(pr)] : []), ...(guardsOn ? [guards(pr)] : [])]);
    },
  });
  for (const { number, why } of gated.withheld) log(`acceptance-gate: #${number} is NOT armed -- ${why}.\n`);
  return gated;
}

/**
 * Whether every acceptance family is off: both switches off and no outside shadow on (agent-org#1580,
 * #1598, #1579). Then nothing is read, checked out or run, and `armable` is `unarmed`.
 *
 * @param readings the five on/off readings the gate's families were reduced to
 * @param readings.acceptanceOn the `A11IGN_PR_ACCEPTANCE_BY_GATE` reading
 * @param readings.guardsOn the `A11IGN_PR_TREE_WIDE_GUARDS_BY_GATE` reading
 * @param readings.shadowGuards the outside home's guard shadow
 * @param readings.shadowAcceptance the outside home's acceptance shadow
 * @param readings.shadowOwned the outside home's owned-paths shadow
 */
function everyFamilyOff({ acceptanceOn, guardsOn, shadowGuards, shadowAcceptance, shadowOwned }: { acceptanceOn: boolean; guardsOn: boolean; shadowGuards: boolean; shadowAcceptance: boolean; shadowOwned: boolean; }): boolean {
  const onFamily = acceptanceOn || guardsOn;
  const onShadow = shadowGuards || shadowAcceptance || shadowOwned;
  return !onFamily && !onShadow;
}

/** agent-org#489: where the switch for `withStaleRefusals` is read; `off` restores the order as it was. */
export const REVIEW_BLOCKED_SWITCH_ENV = "A11IGN_PR_REVIEW_BLOCKED_BY_GATE";

/** What `withStaleRefusals` is given for one repository: the ticket port's one write, the record on the pull request. */
export type StaleRefusalPort = Pick<TicketPort, "postDecision">;

/**
 * The token a record carries, so the next tick's read of the pull request's own comments finds it and says nothing twice.
 * @param oid the commit the refusal was made at
 */
const staleRefusalMarker = (oid: string) => `stale-refusal: ${oid}`;

/**
 * Whether the pull request's own comments already carry the record for this refusal.
 * @param pr the pull request as read, with its comments
 * @param oid the commit the refusal was made at
 */
const staleRefusalRecorded = (pr: any, oid: string): boolean =>
  Array.isArray(pr?.comments) && pr.comments.some((c: any) => String(c?.body ?? "").includes(staleRefusalMarker(oid)));

/**
 * agent-org#489 (Phase 1 of a11ign/a11ign#4505): A REFUSAL POSTED AT AN OLDER HEAD THAN THE PULL REQUEST HAS NOW ORDERS NO ONE, AND THE GATE SAYS SO ON THE PULL REQUEST.
 *
 * The cause's own declaration names this arm as the one only reading settles: `dismiss_stale_reviews` does not clear a `CHANGES_REQUESTED`, so one may stand at a
 * head the author has since replaced (#2049 sat seven hours on one). The reading is a comparison of the review's `commit.oid` with `headRefOid`, data the gate
 * already holds, so the gate does it. What the order asked of the author or the manager (compare, then route) has nothing left to decide:
 *  - the rework is not owed for a head the review never saw (`staleRefusalOf`; an equal patch is the one case it keeps), so the author is not asked for it;
 *  - the fresh look IS owed, and it is the reviewer seat's, which `draft-awaiting-verdict` asks for any green head that carries no verdict at its patch -- the
 *    same cause that already starts `reviewer-<n>` for an AWAITING_REVIEW pull request (#3592). `pr-review-blocked` asking a manager too was a second order for one fact.
 *
 * A REFUSAL AT THE CURRENT HEAD IS UNCHANGED, and is ordered to its labelled owner session directly (`reviewBlockedOrders`'s `ownedBy`) with the manager's set
 * order only for the unowned ones. That routing was already the cause's code; this row adds the comparison in front of it and does not move it.
 *
 * ONE RECORD PER REFUSAL, FOUND IN THE PULL REQUEST'S OWN COMMENTS (the list this tick already read), so a standing stale refusal is said once and not once a tick,
 * and a pull request whose record cannot be posted stays in the order: THE RECORD FIRST, THE STAMP AFTER, so a refusal nobody was told of is never one nobody is
 * ordered about. The stamp (`staleRefusal`) names the commit it was made for.
 *
 * THE SWITCH: `A11IGN_PR_REVIEW_BLOCKED_BY_GATE=off` in the tick's environment returns the pull requests untouched, with no write and no port asked, and the
 * order is today's. The one-line revert in code is the `withStaleRefusals(...)` wrapper in `codeReadings` and in `main`'s `decideArgs`. Live cutover, no shadow phase.
 *
 * @param prs the pull requests as the rest of the tick will read them (`withPatchIds` first: the patch comparison is read off them)
 * @param required the required checks, which `reviewBlocked`'s population is derived from
 * @param opts the port, the environment, the log and the record's clock and scope
 * @param opts.portFor the ticket port of one repository, by `owner/name`: the only way this function reaches a tracker
 * @param opts.env the tick's environment, which holds the `A11IGN_PR_REVIEW_BLOCKED_BY_GATE` switch
 * @param opts.log where a line about the record is said, stderr by default
 * @param opts.now the clock the record's `runId` is made from, injected so a test moves time
 * @param opts.scope the repository the pull requests belong to, `repoNow()` by default
 * @returns `prs` itself when the switch is off or none is stale, else the same list with `staleRefusal` stamped on the ones whose record is on the pull request
 */
export function withStaleRefusals(prs: any[], required: string[] | null, { portFor = (scope: string): StaleRefusalPort => githubTicketAdapter({ run: defaultRun, scope }),
    env = process.env, log = (line: string) => { process.stderr.write(line); }, now = Date.now(), scope = repoNow() }: {
  portFor?: (scope: string) => StaleRefusalPort; env?: Record<string, string | undefined>; log?: (line: string) => void; now?: number; scope?: string;
} = {}): any[] {
  if (env[REVIEW_BLOCKED_SWITCH_ENV] === "off") return prs;
  const byNumber = new Map(prs.map((pr) => [Number(pr?.number), pr]));
  const stamped = new Map<number, string>();
  for (const { number } of reviewBlocked(prs, required)) {
    const pr = byNumber.get(number);
    const oid = staleRefusalOf(pr);
    if (oid === null) continue;
    if (staleRefusalRecorded(pr, oid)) { stamped.set(number, oid); continue; }
    try {
      const head = recordStaleRefusal({ pr, number, oid, portFor, scope, now });
      log(`pr-review-blocked: #${number} was refused at ${oid.slice(0, 8)}, the head is ${head.slice(0, 8)} -- recorded on it, no order.\n`);
    } catch (err) {
      log(`pr-review-blocked: COULD NOT RECORD the stale refusal on #${number} (${String((err as any)?.message ?? err).split("\n")[0].slice(0, 120)}) -- it stays in the order.\n`);
      continue;
    }
    stamped.set(number, oid);
  }
  return stamped.size === 0 ? prs : prs.map((pr) => (stamped.has(Number(pr?.number)) ? { ...pr, staleRefusal: stamped.get(Number(pr.number)) } : pr));
}

function recordStaleRefusal({ pr, number, oid, portFor, scope, now }: { pr: any; number: number; oid: string; portFor: (scope: string) => StaleRefusalPort; scope: string; now: number; }): string {
  const head = String(pr.headRefOid);
  portFor(scope).postDecision({ tracker: TRACKER, scope, id: number }, { role: "work-gate", runId: `tick-${now}`, kind: "pr-review-blocked", text:
    `**work-gate, pr-review-blocked:** the review holding this pull request (\`CHANGES_REQUESTED\`) was posted at \`${oid.slice(0, 8)}\`, and the head is now \`${head.slice(0, 8)}\`, `
    + "pushed after it. The review is not about this head, so neither its author nor a manager was ordered about it (agent-org#489). Only a newer review lifts it, and "
    + "the reviewer seat is asked for one by `draft-awaiting-verdict`, as for any head with no review at its patch.\n\n"
    + `<!-- ${staleRefusalMarker(oid)} -->` });
  return head;
}

/**
 * PURE. agent-org#489: THE COMMIT A PULL REQUEST'S REFUSAL WAS POSTED AT WHEN NO REFUSAL ON IT STANDS AT THE HEAD IT HAS NOW, or `null` when that cannot be said.
 *
 * STALE ONLY WHEN EVERY `CHANGES_REQUESTED` ON IT IS POSITIVELY OLDER, which is the row's "only blocking review". Each one that fails the test below keeps the
 * pull request in the order, as today (EVERY DOUBT IS A WAKE, as #488 and #490 did it):
 *  - a refusal at the current head is live, whoever else refused earlier;
 *  - a refusal whose commit the payload does not name is not a comparison anybody made;
 *  - a refusal whose PATCH is the head's (#3045: a rebase, an update-branch) is the same work refused, so the rework is still owed. Only a patch KNOWN to be
 *    equal keeps it: a patch that could not be read (`patchUnchangedSince`'s `null`, a refused `withPatchIds` read) leaves the comparison to the commits, which is
 *    the row's own, and the reviewer seat is asked either way (`draftOrder` finds no verdict at a head it has not been written at).
 * `reviewStateOf` must say REFUSED too: GitHub's `reviewDecision` is what holds the pull request, and a list of reviews alone is not a decision.
 * @param pr the pull request as read, with its reviews, head and patch ids
 */
export function staleRefusalOf(pr: any): string | null {
  if (reviewStateOf(pr).code !== REVIEW_STATE.REFUSED) return null;
  const head = String(pr?.headRefOid ?? "");
  if (head === "" || !Array.isArray(pr?.reviews)) return null;
  const refusals = pr.reviews.filter((r: any) => r?.state === "CHANGES_REQUESTED").map((r: any) => String(r?.commit?.oid ?? ""));
  const hasNoLiveRefusal = refusals.length === 0 || refusals.some((oid: string) => oid === "" || oid === head || patchUnchangedSince(pr, oid) === true);
  if (hasNoLiveRefusal) return null;
  return refusalCommitOf(pr);
}
