// command: work-gate -- is there work for any session? One cheap read; a wake order per line when yes.
//
// #912's remaining half. `org-watch.ts:713-717` states it in its own comment: "READS 2-4 ARE NOT WIRED
// INTO THIS PATH YET ... the `gh` readers that feed them are the remaining half of #912". This is that
// half, and `utilisation`/`queueReport` get their first caller here.
//
// WHY THIS FILE EXISTS AT ALL. Six sessions each held a standing cron and woke every 10-30 minutes to ask
// a question `node` answers in one API call: 672 model turns a day, most of them finding nothing. That
// exhausted a weekly allowance in three days, and the two Codex reviewers hit their own quota the same
// way. THE CLOCK WAS NEVER THE DEFECT -- a tick that costs no tokens can run all day. The defect was that
// the tick WAS a model turn. So this script is the tick, and a model is woken only with the answer
// already in its prompt.
//
// IT COSTS TWO `gh` CALLS. `gh pr list --json ...,comments,files,changedFiles` answers the whole reviewer
// lane in one (comments included -- that is what makes the verdict question free), and one
// `gh issue list --label ready --json ...,body` answers the engineers'. At two calls it can run every two
// minutes all day inside the rate limit, which is the property the whole design rests on.
//
// `files`/`changedFiles` and `body` were added 2026-09-18 and added NO call: they are extra fields on the
// two reads already being made, and together they let the gate answer B4 -- does this row's declared
// Region overlap a file an open PR already touches -- before it offers the row to anyone. See
// `partitionUnclaimed` for what that was costing.
//
// THIS SCRIPT DECIDES NOTHING ABOUT WHO IS FREE. It answers "is there work", never "who should take it":
// that needs `herdr agent list`'s `agent_status`, and putting it here would make the gate untestable
// without a running org and unrunnable from CI. `wake.ts` owns that half; `row-claim.ts` remains the
// authority on whether a row is actually yours.
import { spawnSync } from "node:child_process";
import { pathToFileURL, fileURLToPath } from "node:url";
import { readFileSync, realpathSync } from "node:fs";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { CLAIM_LABEL } from "./claim-labels.ts";
import { declaredGhAccount } from "./gh-identity.ts";
import { repeatingLinesTick } from "./repeating-lines.ts";
import { readToolAgreement } from "./org-health/board-truth-and-access-readings.ts";
import { fileReleaseIncidents, type ReleaseRuns } from "./org-health/sweep-readings.ts";
import { machineryFlagOn, type CanaryState } from "./org-health/fleet-build-readings.ts";
import { stateEntryPath } from "./host-config.ts";
import { TICK_COST_FILE, TICK_RECORD_FILE, readTickRecordState, tickHealthOf, type TickHealth } from "./work-tick-health.ts";
import { readFlagSwitchesFor } from "./flag-switch-ledger.ts";
import { readNodeStrips } from "./node-strips-types.ts";
import { liveClassRepeatIo, readClassRepeat } from "./class-repeat.ts";
import { retrospectiveTick } from "./org-retro.ts";
import { tapShadowReads } from "./shadow-reads.ts";
import { homeProjectDeclaration } from "./project-config.ts";
import { verifyCheckoutOf, withVerifyStamps } from "./verify-stamp.ts";
import { readTrunkRed } from "./trunk-red.ts";
import { requiredWhenNeeded, ownerOfPr } from "./work-gate/pr-orders/pr-gate-readings.ts";
import { fileOutsideIdleTriage } from "./work-gate/pr-orders.ts";
import { prOwnerRoutingFlagOn, ownerlessUnreached, outsideSessionPrFlagOn } from "./work-gate/tick/tick-decisions-and-flags.ts";
import { sessionPrOutsideNow } from "./work-gate/outside-session-pr.ts";
import { declaredIdentities, VERDICT_DELIVERY_FLAG } from "./review-trust.ts";
import { orgHealthTogether, readSweepFact, rulingOrdersNow, waitTickFacts } from "./work-gate/org-health.ts";
import { approvedUnqueuedNow } from "./approved-unqueued.ts";
import { recordRouteOutcomesOnHost } from "./work-gate/route-outcome-pass.ts";
import { quietOrgHealth } from "./work-gate/org-health-suppression.ts";
import { unparkOtherTrackers, unparkingWaits, withTrackerRows } from "./unpark-satisfied.ts";
import { withWaitingEdges } from "./work-gate/pr-waits.ts";
import { withPrOwners, resolverDefectsOf } from "./work-gate/pr-owners.ts";
import { rowCallCountSignals, liveClaudeTurns, readWaitClearedAt } from "./work-gate/row-call-count-orders.ts";
import { readAgents } from "./herdr-agents.ts";
import { performActions, reportWithheld } from "./work-gate/orders.ts";
import { chainWaitOrders } from "./work-gate/causes/org-health-chain-wait.ts";
import { authorFallbackTimes, holdForIncidentNow, machineryCanaryNow, startGithubStatus } from "./work-gate/causes/org-health-github-incident.ts";
import { cannotAskReport, deadMansSwitch, diskHeadroomTick } from "./work-gate/causes/org-health-host.ts";
import { withStalePrimaryNotice } from "./work-gate/causes/org-health-host-drift.ts";
import { blockingImpactOrders, fileResolverDefects } from "./work-gate/causes/org-health-resolver-defects.ts";
import { reviewerAuthTick } from "./work-gate/causes/org-health-reviewer-auth.ts";
import { baseTipWhenRed } from "./work-gate/causes/pr-checks.ts";
import { readReenqueueState } from "./work-gate/causes/pr-ejected.ts";
import { holdHolderOrdersNow } from "./work-gate/causes/pr-holds.ts";
import { stampLookup, withEvidenceLabelAges, withPatchIds, withCheckMarkers } from "./work-gate/causes/pr-reviews.ts";
import { EXIT, defaultRun, draining, readPrs, readWithFirstWaveTogether, releaseBehindNow, repoNow, runBatch } from "./work-gate/reads/read-memo-and-exit.ts";
import { claimedCommentsForClock, readBranchPrsOfUnclaimed, readClaimedRowComments, readReadyRows, readRowBranches, otherScopesForTick, eventUnreadForTick, rememberOtherScopesRead, primaryDue, primaryLanes } from "./work-gate/reads.ts";
import { type Pacing, orgHealthSkipped, pacedUnread, pacingNow, pacingOn, primaryRefusedLanes, primaryUnread, unpacedNow } from "./work-gate/pacing.ts";
import { answerGivenOrders, bareAnswerLabelOrders, closedAnswerRows, endedAnswerSessionTest, endedSessionLabels, liveWorkspaceLabels, readClosedAnswerRows, rowsOwingAnswers, withAnswerLabel } from "./work-gate/causes/rows-answers.ts";
import { chairmanReadsRefused } from "./work-gate/causes/rows-chairman.ts";
import { offeredRefusalStreaks, partitionUnclaimed } from "./work-gate/causes/rows-claims.ts";
import { closedClaimLabelsWhenListed } from "./work-gate/causes/rows-claims-closed.ts";
import { closedUnderHalfOrders } from "./work-gate/causes/rows-closed-under-half.ts";
import { queueEntryNoRunOrders } from "./work-gate/causes/queue-entry-no-run.ts";
import { epicRowsOf } from "./work-gate/causes/rows-epics.ts";
import { partitionFleetBatch } from "./work-gate/causes/rows-fleet-batch.ts";
import { engineerShareReads } from "./work-gate/causes/rows-offer.ts";
import {
  blockerClearedReading, decide, exitPartial, homeRowsOf, labJobRecordsOrSay, markOutageReads,
  otherScopeTicks, outageThisTick, promotedWhenUnblocked, pullRequestsOfOthers, readArmingOf,
  readHostDrift, readLanes, recordTickFailures, rowsOffBoardOrSay, unreadLanes, withEjections,
  withStaleRefusals,
} from "./work-gate/tick/tick-decisions-and-flags.ts";
import { boardingPortOf, claimStallsWithFacts, closedClaimsWhenWorkerListed, ghQueueTickOrSay, offerHierarchyNow, portOf, readChairmanPriorityOfOffer, readTrackerLanes, reportClearingDrops, settleCitedRepeatingLines, settleOffBoardRows, settleOverdueLists, withClosedClaims } from "./work-gate/tick.ts";
import { REVIEWER_STATE_DIR, type Scope, comparablePrFiles, labelsOf, scopesOf } from "./work-gate/vocabulary.ts";
import { endGateSpan } from "./lib/spawn-census.ts";
import { repeatedOrdersTick } from "./order-verify.ts";
import { conflictingIdleNow, pullReadOf, verdictUndeliveredNow } from "./verdict-delivery.ts";
import { closingsWhenRowsCleared, stripClosedClaims } from "./work-gate-reads.ts";
export { hostDriftOrders, rowsWithOpenPr, stripClosedClaims } from "./work-gate-reads.ts";

/**
 * `blockerClearedReading`'s orders alone, for every caller that has no use for what was dropped (`decide`: the drops are said by `main`, once).
 */
export function blockerClearedOrders(...args: Parameters<typeof blockerClearedReading>) {
  return blockerClearedReading(...args).orders;
}

/**
 * The reads about a scope's ROWS that are made per tick beyond the lists themselves. Run inside `inRepo` for the tracker repository.
 * #1085: `chairmanRows` is the tracker's own verified chairman rows, so a keyed scope offers its chairman's row first as `main` does (the labeller still decides).
 */
export function trackerReadings({ allOpen, rows }: { allOpen: any[]; rows: any[]; }) {
  return { claimedComments: claimedRowCommentsWhenHeld(allOpen) ?? [], epics: epicRowsOf(allOpen),
    closedRows: closedAnswerRows(readClosedAnswerRows(defaultRun, endedAnswerSessionTest)), closings: closingsWhenRowsCleared(allOpen),
    chairmanRows: readChairmanPriorityOfOffer(rows, allOpen).chairmanRows };
}

/**
 * PAID ONLY BY A TICK THAT CAN SEE A CLAIM. The `requiredWhenNeeded` shape: the
 * condition is derived from rows already in hand, so an org holding nothing makes no call.
 *
 * Extracted rather than written inline in `main` for the reason the two above it were -- `main`'s job is
 * to deliver what the gate found, and `complexity` counts every inline ternary there.
 *
 *
 * @returns `null` when not asked or refused -- `decide` treats both the same way
 */
function claimedRowCommentsWhenHeld(openRows: any[], run: (args: string[]) => string = defaultRun): any[] | null {
  const held = openRows.some((r) => labelsOf(r).includes(CLAIM_LABEL));
  return held ? readClaimedRowComments(run) : null;
}

/**
 * (agent-org#1240) THE POOL THIS TICK LEFT, read ONCE PER PROCESS: `readOtherScopes` (inside the first wave, which asks it twice) and `main` both
 * ask it, so the probe is one call. Flag off, it reads nothing and paces nothing.
 */
let tickPool: Pacing | undefined;

function main() {
  refuseUnknownFlags([], { entry: import.meta.url, command: "node packages/agent-org/src/work-gate.ts" });
  emitTick(readGateTick());
}

/** The tick's reads and every decision made from them: `emitTick` turns the result into the orders the tick emits. */
function readGateTick() {
  const githubStatus = endGateSpan("startup", startGithubStatus()); // #3723: FIRST, so its wall overlaps the reads below and never adds to them
  // READ BEFORE ANY GITHUB CALL (#2163), because it is the one reading a `CANNOT_ASK` exit must not hide: a tick
  // that cannot reach GitHub delivers nothing, so on that path the stderr line is the only thing that says the
  // disk is full. Its ORDER is put in front of the others further down.
  const diskOrders = endGateSpan("diskHeadroom", diskHeadroomTick()); endGateSpan("ghQueue", ghQueueTickOrSay()); // #4898: BEFORE any read, which it does not wait on; `main` is at its line limit
  const prs = endGateSpan("readPrs", readPrs());
  const readyRows = endGateSpan("readReadyRows", readReadyRows());

  // BOTH LANES REFUSED IS `CANNOT_ASK`; ONE IS `PARTIAL`. Nothing here may report a refused read as quiet.
  const cannotAsk = cannotAskExit({ prs, readyRows, identity: () => declaredGhAccount() }); // #1332: a tick that could not read still owes the canary its one blind sample
  if (cannotAsk !== null) process.exit(cannotAsk);
  // agent-org#1369: an outside pull request idle a week files its triage row HERE, and wakes no session. After the refusal exit, so a refused read files nothing.
  fileOutsideIdleTriage(prs ?? [], { declared: declaredIdentities(), nowMs: Date.now(), run: defaultRun, log: (line) => process.stderr.write(line), enabled: prOwnerRoutingFlagOn() });

  // The third read is only needed to size the refill, and a refused one must not read as an empty shelf.
  // #3566: this one, `needs:chairman` and the open rows (`openRowsRead`) are asked TOGETHER, and with the other repositories' lists (slice 6).
  // agent-org#1240: BELOW THE POOL'S RESERVE (flag on), `orgHealth` is skipped and REPORTED unread (`pacedSkips`); below the FLOOR the other repositories are too (agent-org#1417)
  const pacing = endGateSpan("pacing", tickPacing());
  // agent-org#1240: ON AN EVENT-GATED TICK the primary's tracker lanes are read only when an event named it (or its sweep is due), and `orgHealth` with them; the other repositories the events did not name are dropped. Each is REPORTED unread
  const declaredOthers = scopesOf([homeProjectDeclaration()]).filter((scope) => scope.key !== "");
  const primaryRead = primaryDue(defaultRun, homeScopeOf());
  const { promotableRows, chairmanBlocked, openRowsRead, otherScopes } = readLanesAfterOutageCheck(); endGateSpan("readLanes");
  const eventUnread = eventUnreadForTick(pacing, defaultRun, declaredOthers); // read BEFORE the memory is stamped: a repository just read would otherwise look dropped
  rememberHomeRead({ primaryRead, promotableRows, chairmanBlocked, openRowsRead, otherScopes });
  const pacedSkips = [{ refused: pacedUnread(pacing, { others: declaredOthers.length > 0 }) }, { refused: primaryUnread(pacing, { primaryRead }) }, { refused: eventUnread }]; const reenqueueState = readReenqueueState(); const waitReads = endGateSpan("waitReads", waitReadsBeforeDecide(prs, otherScopes, openRowsRead, reenqueueState)); // #3095: `otherScopes` is read here, once -- B4 below compares with their pull requests, and `otherScopeTicks` ticks them
  // agent-org#5177: the other trackers' parked rows, which `otherScopeTicks` ticks but the home seam never reads; flag `rows.autoUnpark` in `machinery-canary.json` (not project.json), default OFF.
  unparkOtherTrackersNow(reenqueueState, otherScopes, waitReads);
  const unreadChairmanRows = endGateSpan("chairmanReads", chairmanReadsRefused(chairmanBlocked ?? [])); // #3390: said, not skipped -- an unread row is not an unanswered one
  sayUnreadChairmanRows(unreadChairmanRows);
  // ONE COALESCE PER REFUSED LANE, NAMED. `prs ?? []` was written three times and `readyRows ?? []` twice;
  // each repetition is a branch `complexity` counts, and the names say what an empty list MEANS here --
  // a lane that could not be read, already reported as PARTIAL below, never a lane that is empty.
  const { openPrs, rows } = coalescedLanes(prs, readyRows);
  const prFiles = endGateSpan("prFiles", comparablePrFiles([...openPrs, ...pullRequestsOfOthers(otherScopes)]));
  const drain = draining();
  // ONE READ, THREE CAUSES -- and the refusal is kept BESIDE the coalesced list rather than instead of
  // it. `decide`'s label-derived causes want a list to filter, and an empty one is the right degradation
  // there; the dead man's switch needs to tell "refused" from "empty", so it is handed the raw result.
  // Both names exist so neither reader has to infer which of the two it was given (#1938).
  const allOpen = endGateSpan("promoted", promotedWhenUnblocked(openRowsRead ?? [])); // #4064: BEFORE any cause reads the rows, so a row promoted here is not offered to `product-manager` as unpromoted
  const { claimedComments, closedRows, closings, closedClaims, closedClaimLabels, agents: herdrListing } = readOpenRowFollowUps(allOpen); endGateSpan("followUps"); // #3566: asked together, each still conditional on the rows in hand
  const strippedClosedClaims = stripClosedClaims(closedClaimLabels); endGateSpan("stripClosedClaims"); // #3883: the closed rows whose holder herdr does not list lose their claim labels, in the tick that read them
  recordRouteOutcomesOnHost({ listed: closedClaimLabels !== null, gh: defaultRun }); endGateSpan("routeOutcomes"); // agent-org#752: the outcome of each closed routed row, written here because the log is on this host and the close script runs on a runner
  // #2031: A LOCAL git CALL, NOT AN API ONE -- it adds nothing to `GH_READS` and cannot be refused by an
  // exhausted pool, which is the whole reason the detection can exist. `GIT_READS` counts it.
  const offerHierarchy = endGateSpan("offerHierarchy", offerHierarchyNow(rows, allOpen)); // #4524: who the chairman's rows are, from the tracker's history, and the declared milestone ranking
  const rowBranches = endGateSpan("rowBranches", readRowBranches()), branchPrs = endGateSpan("branchPrs", readBranchPrsOfUnclaimed(rows, rowBranches)); // #3892: one `pr list` per branch of an unclaimed row, none when there is none
  const pools: import("./org-health/claim-and-tick-readings.ts").PoolReading[] = []; // #3448: the GraphQL budget the off-board read names, handed to the org-health tick
  const offBoard = rowsOffBoardOrSay(undefined, pools), primaryDrift = readPrimaryDriftNow(); endGateSpan("offBoard+primaryDrift"); // #2781: local git, once; it feeds `decide` and banners its orders
  // #1969: NAMED RATHER THAN CALLED TWICE. `shouldBeMerging` needs the same answer `decide` does, and
  // `requiredWhenNeeded` makes a `gh` call when anything is red -- calling it inline in both places would
  // pay for it twice on exactly the red tick this row is about.
  const required = endGateSpan("required", requiredWhenNeeded(openPrs));
  const baseTip = endGateSpan("baseTip", baseTipWhenRed(openPrs)), armingSplit = endGateSpan("arming", readArmingOf(openPrs, required)); // #3019: BEFORE the arguments -- ejected PRs are stamped onto `prs` and leave `unarmed`; agent-org#488: the gate arms a lone unarmed one here
  const decideArgs = { primaryDrift, primaryPaced: !primaryRead, prs: endGateSpan("withStaleRefusals", withStaleRefusals(endGateSpan("withVerifyStamps", withVerifyStamps(endGateSpan("withEjections", withEjections(endGateSpan("withWaitingEdges", withWaitingEdges(endGateSpan("withPrOwners", withPrOwners(endGateSpan("withEvidenceLabelAges", withEvidenceLabelAges(endGateSpan("withPatchIds", withPatchIds(withCheckMarkers(openPrs, defaultRun, required), defaultRun, required)))), allOpen, stampLookup(), { agents: liveWorkspaceLabels, ended: endedSessionLabels })), allOpen, { dir: REVIEWER_STATE_DIR })), armingSplit?.ejections)), { checkout: verifyCheckoutOf("") })), required)), readyRows: rows, promotableRows: promotableRows ?? [],
    chairmanBlocked: chairmanBlocked ?? [], prFiles, drain, required, baseTip, waitFacts: waitReads?.facts ?? null,
    epics: epicRowsOf(allOpen),
    answerOwed: rowsOwingAnswers({ openRows: allOpen, openPrs, closedRows: closedAnswerRows(closedRows) }),
    openRows: allOpen,
    // #2110: CONDITIONAL, and the condition is answered for free from the list already in hand --
    // `readOpenRows` fetched the labels, so "is anything claimed at all" costs no call. A quiet org with
    // nothing in progress pays nothing; a busy one pays exactly one, whatever the size of the queue.
    claimedComments: claimedComments ?? [],
    // #2470: the SAME comments, read once, and the raw `null` kept for the reader that must tell "refused" from "none".
    ...endGateSpan("claimStalls", withClosedClaims(claimStallsWithFacts(openRowsRead, claimedComments, prs, otherScopes, { openRowsPaced: !primaryRead }, waitReads?.facts ?? null), closedClaims)), // #3451: the orders AND the facts they were built from
    // #1969: CONDITIONAL, and the condition is answered for free from the list already in hand.
    // `shouldBeMerging` reads `openPrs`; only if it finds a green, unheld, non-draft PR is the
    // merge-queue call made at all.
    unarmed: armingSplit === null ? null : armingSplit.unarmed, rowBranches, branchPrs, claimRefusals: endGateSpan("claimRefusals", offeredRefusalStreaks(rows, prFiles, { rowBranches, branchPrs, openRows: allOpen, chairmanRows: offerHierarchy.chairmanRows })), offerHierarchy,
    // #2174: A LOCAL READ, NOT AN API ONE -- a `readdir`, some `readFileSync` and one `systemctl` spawn
    // per shipped timer. It adds nothing to `GH_READS` and cannot be refused by an exhausted pool, which
    // is what lets the detection exist at all.
    hostDrift: endGateSpan("hostDrift", readHostDrift()),
    // #2286: CONDITIONAL, and the condition is answered for free from the list already in hand.
    closings,
    // #2356: `null` for a refused read or a green `main`, and the two need no telling apart HERE -- both
    // emit nothing, and a refused read is not reported as health because nothing else reads "trunk is fine".
    trunkRed: endGateSpan("trunkRed", readTrunkRed()),
    // #2075: ONE GRAPHQL CALL, READ PER ISSUE. `null` (refused) emits nothing and is said on stderr below. agent-org#490: `settleOffBoardRows` boards the rows whose label names a Status first.
    // #2691's `callCountSignals` is beside it, costing no `GH_READS`; `claimedComments` (#2710's window anchor) is the SAME read made above.
    offBoard: endGateSpan("settleOffBoard", settleOffBoardRows(offBoard, { openRows: allOpen, portFor: boardingPortOf })), callCountSignals: endGateSpan("callCountSignals", rowCallCountSignals(allOpen, liveClaudeTurns(), claimedComments, { waitClearedAt: readWaitClearedAt })), bareAnswerLabels: endGateSpan("bareAnswerLabels", bareAnswerLabelOrders(withAnswerLabel([...allOpen, ...openPrs]), defaultRun, Date.now())), answerGiven: endGateSpan("answerGiven", answerGivenOrders(allOpen)), labJobs: endGateSpan("labJobs", labJobRecordsOrSay()), ...endGateSpan("engineerShare", engineerShareReads(allOpen)) }; const decided = endGateSpan("decide", withStalePrimaryNotice(decideAndTap(decideArgs), primaryDrift)); // #2711, #2729, #3632; `main` is at its 90-line limit
  const others = endGateSpan("otherScopes", otherScopeTicks({ drain }, otherScopes, openPrs, homeRowsOf(allOpen))); // #4386: `homeRowsOf` -- so an atomaut pull request is owned by the worker its branch names. #2618: the OTHER declared repositories -- none for one project, whose orders are what they were
  endGateSpan("tickFailures", recordTickFailures({ trunkRed: decideArgs.trunkRed, keyedTrunkReds: others.map((tick) => ({ repo: tick.repo, red: tick.trunkRed })), prs: decideArgs.prs }));
  endGateSpan("resolverDefects", fileResolverDefects([...resolverDefectsOf(decideArgs.prs, allOpen), ...others.flatMap((tick) => tick.defects)])); // #4386: a fallback order for a PR that named a live claimant files its own defect, once per PR
  const outageNow = outageThisTick({ prs, readyRows, promotableRows, chairmanBlocked, openRows: openRowsRead, claimedComments, offBoard, others, primaryRead });
  const incident = endGateSpan("incident", holdForIncidentNow(githubStatus, [...decided, ...others.flatMap((tick) => tick.orders)], { prs: [...openPrs, ...pullRequestsOfOthers(otherScopes)], required }));
  const { delivered: orders, performed: performedOnPrs } = endGateSpan("performActions", performActions(markOutageReads(incident.orders, { outage: outageNow })));
  return { armingSplit, branchPrs, decideArgs, decided, diskOrders, drain, herdrListing, incident, offerHierarchy, orders, pacedSkips, pacing, pools, prFiles,
    prs, primaryRead, promotableRows, readyRows, reenqueueState, required, rowBranches, rows, strippedClosedClaims, waitReads, chairmanBlocked,
    claimedComments, allOpen, openPrs, openRowsRead, otherScopes, others, performedOnPrs };
}

/**
 * #1332: A TICK THAT CANNOT ASK. Both primary lanes refused means nothing was examined: the tick says so on stderr, records ONE blind sample (`blind-ticks` reads 1),
 * and returns the exit code `main` exits with. A tick that read a primary lane returns `null` and touches nothing here. The sample's orders are dropped on purpose: a tick
 * that read nothing wakes no session, and a standing order is repeated by the next tick that can see.
 */
export function cannotAskExit({ prs, readyRows, identity, run = defaultRun, now, dir, io, write = (text: string) => process.stderr.write(text) }: {
  prs: any[] | null; readyRows: any[] | null; identity: () => ReturnType<typeof declaredGhAccount>; run?: typeof defaultRun; now?: number; dir?: string;
  io?: Parameters<typeof machineryCanaryNow>[0]["io"]; write?: (text: string) => void;
}): number | null {
  if (prs !== null || readyRows !== null) return null;
  write(cannotAskReport({ run, identity: identity() }));
  tickLanes({ prs, readyRows, others: [], pacedSkips: [], unarmed: null, releaseRuns: null, run, now, dir, io });
  return EXIT.CANNOT_ASK;
}

/**
 * #1332 / #1329: THE LANES OF ONE TICK, read once and handed two ways. The canary's sample counts the lanes the tick REFUSED: a repository the gate skipped by
 * design (paced, or no event named it) is not blind, so it is not passed to the canary. The PARTIAL line names every lane the tick did not read, the skipped ones
 * included, so a skip is never reported clean. Both come from the same reads here, so nothing in `main` chooses between them.
 */
export function tickLanes({ prs, readyRows, others, pacedSkips, primaryRefused = [], ...canary }: Omit<Parameters<typeof machineryCanaryNow>[0], "unread"> & { prs: any[] | null; readyRows: any[] | null; others: { refused: string[]; }[]; pacedSkips: { refused: string[]; }[]; /** agent-org#1401: the primary's tracker lanes that were asked and refused (`primaryRefusedLanes`) */ primaryRefused?: string[]; }): { orders: any[]; unread: string[]; refused: string[]; paced: string[]; } {
  const refused = [...unreadLanes({ prs, readyRows, others }), ...primaryRefused];
  const paced = pacedSkips.flatMap((skip) => skip.refused);
  return {
    orders: machineryCanaryNow({ ...canary, unread: refused }),
    unread: [...refused, ...paced],
    refused, paced,
  };
}

/**
 * (#3566, slice 5) THE READS THAT NEED THE OPEN ROWS IN HAND, ASKED TOGETHER: the claimed rows' comments, the label list that opens the closed-answer
 * read, the recently-closed rows, and (#3535) the closed rows still carrying a claim. Each stays CONDITIONAL on the rows exactly as before (`claimedRowCommentsWhenHeld`, `closingsWhenRowsCleared`
 * decide from `allOpen`, so a quiet tracker asks for nothing extra: the rehearsal asks only what the rows in hand ask for). The closed-answer
 * read's two searches are built from its label list's answer, so only the label list joins the batch and the searches follow one at a time.
 * `null` is each read's own refusal (#1286), and `closedRows` is raw, for `closedAnswerRows` to say.
 *
 * `listWorkspaces` is herdr's listing, read ONCE and before the rehearsal (which runs `read` twice, so a spawn inside it would be two). It defaults to the live
 * listing only for the live `gh`, as `batch` does: a test's `run` stands for `gh` alone and must not spawn `herdr`.
 */
export function readOpenRowFollowUps(allOpen: any[], run: (args: string[], repo?: string) => string = defaultRun, batch: typeof runBatch | undefined = run === defaultRun ? runBatch : undefined,
  listWorkspaces: typeof readAgents | undefined = run === defaultRun ? readAgents : undefined, ended: () => Map<string, number> = endedSessionLabels) {
  const agents = listWorkspaces === undefined ? [] : listWorkspaces();
  return readWithFirstWaveTogether((read) => ({
    claimedComments: claimedRowCommentsWhenHeld(allOpen, read),
    closedRows: readClosedAnswerRows(read, listWorkspaces === undefined ? null : () => endedAnswerSessionTest(agents, ended)), // agent-org#1636: the ended sessions' labels are not asked for, by the SAME herdr listing as the claims below (never a second read), and only the live `gh` has one
    closings: closingsWhenRowsCleared(allOpen, read),
    closedClaims: closedClaimsWhenWorkerListed(agents, read),
    closedClaimLabels: closedClaimLabelsWhenListed(listWorkspaces === undefined ? null : agents, read), // #3883: the SAME listing, never a second read of herdr
    agents: listWorkspaces === undefined ? null : agents, // #4205: and the dead man's switch reads the same listing; `null` is "not asked", which counts every claim
  }), run, batch);
}

/** The primary's own scope: the declaration's key `""`, which `scopesOf` gives first. `undefined` if the declaration names none, and the primary is then always read. */
function homeScopeOf(): Scope | undefined {
  return scopesOf([homeProjectDeclaration()]).find((scope) => scope.key === "");
}

export function tickPacing(): Pacing {
  tickPool ??= pacingOn() ? pacingNow(defaultRun) : unpacedNow();
  return tickPool;
}

/**
 * (#3566, slice 6) THE TRACKER LANES AND THE OTHER REPOSITORIES' LISTS, ONE WAVE. `readTrackerLanes` and `readOtherScopes` each made their first reads
 * together, but one after the other: a gate run with its spawns traced showed the tracker's three calls as one batch (1.7 s) and the other repositories'
 * seven as the next (1.3 s), neither needing the other's answer. Asked here, the calls of both go out as one batch and cost the slowest. The readers
 * are called with the rehearsal's own `run`, so they make no batch of their own, and only WHEN the waiting happens moves. It is asked AFTER the outage
 * check, as slice 5 asks the tracker lanes (an outage tick must not ask more refused questions), and so `readPrs` and `readReadyRows`, which that check
 * reads, stay outside it.
 */
export function readLanesAfterOutageCheck(run: (args: string[], repo?: string) => string = defaultRun, batch: typeof runBatch | undefined = run === defaultRun ? runBatch : undefined) {
  // agent-org#1240: on an event-gated tick the primary's tracker lanes are read only when an event named the home repository (or its sweep is due); otherwise they are the refused nulls
  return readWithFirstWaveTogether((read) => ({ ...primaryLanes(read, homeScopeOf(), () => readTrackerLanes(read), { promotableRows: null, chairmanBlocked: null, openRowsRead: null }), otherScopes: readOtherScopes(read) }), run, batch);
}

/**
 * Every NON-PRIMARY scope the declaration lists, with its lanes read ONCE. Empty for one project, which is what keeps one project's orders
 * identical to what they were. #3095: read BEFORE the primary's own B4 comparison, because that comparison needs these pull requests too,
 * and handed on to `otherScopeTicks` so it is not a second read.
 * (#3566) THEIR FIRST READS GO OUT TOGETHER (`readWithFirstWaveTogether`), one wait for the repositories instead of one per repository.
 * @param run how commands run, `defaultRun` by default
 *  @param [batch] the default is `runBatch` for `gh` itself and none for a `run` handed in
 */
export function readOtherScopes(run: (args: string[], repo?: string) => string = defaultRun, batch: typeof runBatch | undefined = run === defaultRun ? runBatch : undefined): { scope: Scope; read: ReturnType<typeof readLanes>; }[] {
  const scopes = scopesOf([homeProjectDeclaration()]).filter((scope) => scope.key !== "");
  // agent-org#1240: BELOW THE FLOOR none are read (and `main` reports them unread); between the floor and the reserve they are read (agent-org#1417); on a webhook tick (flag on) only the repositories the events named, and those due a sweep; every one otherwise
  const wanted = otherScopesForTick(run, scopes, tickPacing());
  return readWithFirstWaveTogether((aimed) => wanted.map((scope) => ({ scope, read: readLanes(scope, aimed) })), run, batch);
}

/**
 * #2849: `decide`, with the call RECORDED for the shadow-window runner (#2846): the arguments it was given and its RAW return, before
 * `withStalePrimaryNotice`. A helper rather than three lines in `main`, which is at its physical-line limit. DORMANT unless
 * `<stateDir>/shadow-window-open` exists, and a failed write is a stderr line, never a different tick (`shadow-reads.ts`).
 */
function decideAndTap(args: Parameters<typeof decide>[0]): ReturnType<typeof decide> {
  const orders = decide(args);
  tapShadowReads({ args, orders, stateDir: REVIEWER_STATE_DIR });
  reportClearingDrops(args);
  return orders;
}

/**
 * #1075: THE WAIT READ, ONCE, AHEAD OF THE DECISION -- so `partitionUnclaimed` can shelve a ready row whose body names a condition not yet true. `orgHealthNow`
 * takes this SAME read as its `readWaits` (below), so the gate makes the wait reads it always made, only earlier. A refused list is `null`, and the offer fails open.
 */
function waitReadsBeforeDecide(prs: any[] | null, otherScopes: Parameters<typeof pullRequestsOfOthers>[0], openRowsRead: any[] | null, state: CanaryState) {
  return waitTickFacts({ prsRead: prs === null ? null : [...prs, ...pullRequestsOfOthers(otherScopes)], openRowsRead: withTrackerRows(openRowsRead, otherScopes, state), now: Date.now() });
}

/**
 * `update-primary.ts --drift` -- SPAWNED, like `readHostDrift`, so the gate and `primary:update` read one question with one
 * reader and the gate's import closure does not grow. `null` for every unreadable case (a spawn that failed, a non-zero exit,
 * unparseable output, `asked: false`), which is silence and never a clean primary.
 */
function readPrimaryDriftNow(): import("./update-primary.ts").PrimaryDrift | null {
  const run = spawnSync(process.execPath, [fileURLToPath(new URL("./update-primary.ts", import.meta.url)), "--drift"], { encoding: "utf8" });
  if (run.status !== 0 || typeof run.stdout !== "string") return null;
  try {
    const parsed = JSON.parse(run.stdout);
    return parsed?.asked === true && parsed.drift ? parsed.drift : null;
  } catch {
    return null;
  }
}

/** The tick's orders: the ones it has, the org-health and reenqueue checks it runs, and the exit code for what it did. */
function emitTick({ armingSplit, branchPrs, decideArgs, decided, diskOrders, drain, herdrListing, incident, offerHierarchy, orders, pacedSkips, pacing, pools, prFiles,
  prs, primaryRead, promotableRows, readyRows, reenqueueState, required, rowBranches, rows, strippedClosedClaims, waitReads, chairmanBlocked,
  claimedComments, allOpen, openPrs, openRowsRead, otherScopes, others, performedOnPrs }: ReturnType<typeof readGateTick>) {
  const performed = performedOnPrs + strippedClosedClaims; // #3883: a tick that took labels off a closed row did something, and must not read as an idle org
  orders.push(...incident.signal);
  // #4602: THE SAME `blocked` THE TICK REPORTS AS WITHHELD (below), counted per holder and over time -- computed once, so the count and the report cannot disagree.
  const shelvedHere = partitionUnclaimed(rows, prFiles, { rowBranches, branchPrs, openRows: allOpen, chairmanRows: offerHierarchy.chairmanRows, waitFacts: waitFactsOf(waitReads) }).blocked;
  const keyedTrackers = otherScopes.flatMap(({ scope, read }) => (scope.tracker === null ? [] : [[scope.tracker.repo, read.openRows ?? []] as const])); // agent-org#695: each keyed tracker's rows by repository, which its shelvings' bare numbers are among
  const shelvedElsewhere = others.flatMap((tick, at) => tick.blocked.map((row) => ({ ...row, repo: otherScopes[at].scope.tracker?.repo })));
  orders.push(...endGateSpan("blockingImpact", blockingImpactOrders({ shelved: [...shelvedHere, ...shelvedElsewhere], openRows: allOpen, trackers: Object.fromEntries(keyedTrackers), prs: [...openPrs, ...pullRequestsOfOthers(otherScopes)], stateDir: REVIEWER_STATE_DIR })));
  orders.push(...endGateSpan("chainWait", chainWaitOrders({ prs: [...openPrs, ...pullRequestsOfOthers(otherScopes)], rows: allOpen, stateDir: REVIEWER_STATE_DIR, state: readReenqueueState(), now: Date.now(), log: (line) => process.stderr.write(line) }))); // a11ign#5126: flag `queue.chainWaitWake`, OFF by default
  orders.push(...endGateSpan("closedUnderHalf", closedUnderHalfOrders({ prs: [...openPrs, ...pullRequestsOfOthers(otherScopes)], homeRepo: repoNow(), stateDir: REVIEWER_STATE_DIR, state: readReenqueueState(), log: (line) => process.stderr.write(line),
    trackers: [{ repo: repoNow(), rows: openRowsRead }, ...otherScopes.flatMap(({ scope, read }) => (scope.tracker === null ? [] : [{ repo: scope.tracker.repo, rows: read.openRows }]))] }))); // a11ign#5125: a row closed under an open half is said once; `null` rows are a refused read and say nothing
  orders.push(...endGateSpan("queueEntryNoRun", queueEntryNoRunOrders({ prs: [...openPrs, ...pullRequestsOfOthers(otherScopes)], scope: repoNow(), run: defaultRun, state: readReenqueueState(), stateDir: REVIEWER_STATE_DIR, now: Date.now(), log: (line) => process.stderr.write(line) }))); // agent-org#1195: flag `queue.queueEntryNoRun`, OFF by default; reads and writes nothing while it is
  // agent-org#1667: read ONCE, with the rest of the canary's state; the named reading (`orgHealth`) and the canary's count both come from it
  const sessionPrOutsideOn = outsideSessionPrFlagOn({ asked: undefined }, () => reenqueueState);
  const sessionPrNamed = sessionPrOutsideNow({ on: sessionPrOutsideOn, prs, declared: declaredIdentities() });
  const releaseSeen: { runs?: ReleaseRuns | null } = {}; // a11ign#5100: the release read `orgHealthNow` makes, kept for the canary, so it costs no second call
  const boardSeen: { offers?: number | null } = {}; // a11ign#5681: the board offers `orgHealthNow` made this tick, kept for the canary; unset is unknown
  orders.push(...endGateSpan("reviewerAuth", reviewerAuthTick({ orders })), ...endGateSpan("repeatingLines", repeatingLinesTick({ settle: (groups) => settleCitedRepeatingLines(groups, { openRows: [...(openRowsRead ?? []), ...otherScopes.flatMap(({ read }) => read.openRows ?? [])], portFor: portOf }) })), ...endGateSpan("orgHealth", orgHealthSkipped(pacing, { primaryRead }) ? [] : orgHealthTogether({ prsRead: prs, keyedPrsRead: pullRequestsOfOthers(otherScopes), readyRead: readyRows, openRowsRead, claimedComments: claimedCommentsForClock(allOpen, claimedComments), decideArgs, decided, held: incident.held, pools }, { readToolAgreement, readNodeStrips,
    raiseReleaseIncidents: (reads) => { fileReleaseIncidents(reads, { run: defaultRun, tracker: repoNow() }); }, // agent-org#887: every repository the org releases; the project's runs are read in the wave below
    readClassRepeat: () => readClassRepeat(defaultRun, repoNow(), liveClassRepeatIo()), readReleaseBehind: releaseBehindNow, readFlagSwitches: readFlagSwitchesFor(openRowsRead), readTickRecord: () => readTickRecordState(stateEntryPath(TICK_RECORD_FILE)), readTickHealth: tickHealthNow, readSweeps: readSweepFact, readWaits: unparkingWaits(() => waitReads, { run: defaultRun }), readSessionPrOutside: () => ({ enabled: sessionPrOutsideOn, prs: sessionPrNamed === null ? null : sessionPrNamed.map((pr) => ({ ...pr, since: reenqueueState.memo[`outside:${pr.number}`] ?? Date.now() })) }) },
    // agent-org#1225: the org's gh reads asked together (the wave), then the effects above, in their order, on the data the wave read
    { repo: repoNow(), openRowsRead, claimedComments: claimedCommentsForClock(allOpen, claimedComments), now: Date.now(), onReleaseRuns: (runs) => { releaseSeen.runs = runs; }, onBoardTruthOffers: (count) => { boardSeen.offers = count; } })),
    ...endGateSpan("rulingOrders", rulingOrdersNow({ prsRead: prs, openRowsRead, now: Date.now() })),
    ...holdHolderOrdersNow({ prs: prs === null ? null : [...prs, ...pullRequestsOfOthers(otherScopes)] })); // #2848, #2936, #2997, #4020, #4970: before the dead man's switch -- a repeating line, a stuck org: something found
  endGateSpan("holdHolders");
  // #1329: THE CANARY COUNTS REFUSED LANES ONLY. A repository the gate skipped BY DESIGN (paced, or no event named it) is not blind, so it
  // stays out of `blind-ticks`; it is still named on the PARTIAL line below, which is where a skipped lane is reported.
  // agent-org#1649: the verdict reading and the conflicting-pull-request reading are both read only while `reviews.verdictDelivery` is ON
  const verdictDeliveryOn = machineryFlagOn(reenqueueState, VERDICT_DELIVERY_FLAG);
  const lanes = tickLanes({ prs, readyRows, others, pacedSkips, primaryRefused: primaryRefusedLanes({ promotableRows, chairmanBlocked, openRowsRead }, { primaryRead }), unarmed: armingSplit === null ? null : armingSplit.unarmed, releaseRuns: releaseSeen.runs ?? null, boardTruthOffers: boardSeen.offers ?? null, suppressions: incident.suppressions, stranded: armingSplit?.stranded ?? [], ownerless: ownerlessUnreached(prs, required), authorFallbacks: authorFallbackTimes(), sessionPrOutside: sessionPrNamed === null ? null : sessionPrNamed.map((pr) => pr.number), conflictingIdle: conflictingIdleNow({ on: verdictDeliveryOn, prs, agents: herdrListing, ownerOf: ownerOfPr }), verdictUndelivered: verdictUndeliveredNow({ on: verdictDeliveryOn, dir: REVIEWER_STATE_DIR, pull: pullReadOf(defaultRun, repoNow()) }), ejectedNetwork: armingSplit === null ? null : armingSplit.networkNotRequeued.flatMap((ejection) => (ejection.at === null ? [] : [ejection.at])) }); // agent-org#1648: a red chairman pull request no order reaches; agent-org#1666: the account's authoring calls, from the ledgers
  orders.push(...lanes.orders); endGateSpan("machineryCanary"); // a11ign#5100, a11ign#5125
  endGateSpan("approvedUnqueued", approvedUnqueuedNow({ prs: prsPlusOthers(prs, otherScopes), repos: homeProjectDeclaration().tracker.map((t) => t.repo), repo: repoNow(), stateDir: REVIEWER_STATE_DIR, run: defaultRun })); // agent-org#893: the daily reading on #928; never throws, adds no order
  // FIRST OF ALL, AND ON PURPOSE (#2163): `wake` delivers in this order and records each delivery with a write, so
  // on a full disk the tick can end partway. The order that says the disk is full must not be the one behind it.
  orders.unshift(...diskOrders);
  orders.push(...endGateSpan("repeatedOrders", repeatedOrdersTick())); // #5147: flag-gated (`orders-verifiable`); a repeat the holder ignored is an incident, filed once
  orders.push(...deadMansSwitch({ orders, drain, performed, openRows: openRowsRead, agents: herdrListing }), ...retrospectiveTick()); endGateSpan("deadMansSwitch+retrospective"); // #2938: AFTER the switch, which reads `orders` -- a once-a-day offer must not mask a stall
  // #4065: LAST, and AFTER the switch above: a stuck org that found something is not a quiet org, even when `ceo` is not woken for it. Only the `org-health` orders to `ceo` are held, and the digest rides the first order `ceo` still gets.
  const emitted = quietOrgHealth(settleOverdueLists(orders, { portFor: portOf }), { dir: REVIEWER_STATE_DIR }); endGateSpan("settleOrders"); // agent-org#491: the `overdue` list is a row write, not an order
  for (const order of emitted) process.stdout.write(`${JSON.stringify(order)}\n`);

  // BOTH SHELVES ON ONE LINE-SHAPE. The engineer pool's B4/declared-wait shelvings and the fleet batch's
  // (#2027) are the same fact -- work the gate can see and is deliberately not offering -- and a row that
  // leaves a set silently is the defect both filters exist to fix.
  endGateSpan("reportWithheld", reportWithheld({ drain, blocked: [...shelvedHere, ...partitionFleetBatch(allOpen).waiting, ...others.flatMap((tick) => tick.blocked)] }));

  const { unread, refused, paced } = lanes;
  if (unread.length > 0) exitPartial({ refused, paced }, emitted.length);
  // PERFORMED COUNTS AS WORK. A tick that marked a draft ready did something, and exiting QUIET would
  // report it as an idle org to every reader of this exit code.
  process.exit(emitted.length > 0 || performed > 0 ? EXIT.WORK : EXIT.QUIET);
}

/**
 * (#1240) REMEMBERS THE POOL'S READ OF THE HOME SCOPE: whether the home lanes were read this tick decides whose sweeps the other repositories' are stamped against.
 * @param options the home lanes of one tick, as `readGateTick` read them
 * @param options.primaryRead whether the primary's own tracker lanes were asked and read
 * @param options.promotableRows the promotable rows read, or the refused `null`
 * @param options.chairmanBlocked the chairman-blocked rows read, or the refused `null`
 * @param options.openRowsRead the open rows read, or the refused `null`
 * @param options.otherScopes the other repositories' lists, each with its lanes read once
 */
function rememberHomeRead({ primaryRead, promotableRows, chairmanBlocked, openRowsRead, otherScopes }: {
  primaryRead: boolean; promotableRows: unknown; chairmanBlocked: unknown; openRowsRead: unknown; otherScopes: Parameters<typeof rememberOtherScopesRead>[0];
}) {
  const isHomeRead = primaryRead && promotableRows !== null && chairmanBlocked !== null && openRowsRead !== null;
  rememberOtherScopesRead(otherScopes, isHomeRead ? (homeScopeOf()?.key ?? null) : null);
}

/**
 * (#5177) unparks the other trackers' parked rows, which `otherScopeTicks` ticks but the home seam never reads; flag `rows.autoUnpark` in `machinery-canary.json` (not project.json), default OFF.
 * @param reenqueueState the reenqueue state the flag is read from
 * @param otherScopes the other repositories' lists, each with its lanes read once
 * @param waitReads the wait reads made ahead of the decision, or the refused `null`
 */
function unparkOtherTrackersNow(reenqueueState: CanaryState, otherScopes: { scope: Scope; read: ReturnType<typeof readLanes>; }[], waitReads: ReturnType<typeof waitReadsBeforeDecide>) {
  unparkOtherTrackers({ state: reenqueueState, scopes: otherScopes.flatMap(({ scope, read }) => (scope.tracker === null ? [] : [{ repo: scope.tracker.repo, rows: read.openRows }])), facts: waitReads?.facts ?? null, now: Date.now(), run: defaultRun, log: (line) => process.stderr.write(line) });
}

/**
 * SAYS ON STDERR the chairman rows whose timeline could not be read: an unread row is not an unanswered one (#3390).
 * @param unreadChairmanRows the rows whose timeline read was refused
 */
function sayUnreadChairmanRows(unreadChairmanRows: number[]): void {
  if (unreadChairmanRows.length > 0) process.stderr.write(`chairman-answered: could not read the timeline of ${unreadChairmanRows.map((n) => `#${n}`).join(", ")}; those rows are NOT checked this tick\n`);
}

/**
 * ONE COALESCE PER REFUSED LANE, NAMED: the names say what an empty list MEANS here -- a lane that could not be read, already reported as PARTIAL, never a lane that is empty.
 * @param prs the pull-request lane as read, or `null` when refused
 * @param readyRows the ready-rows lane as read, or `null` when refused
 */
function coalescedLanes(prs: any[] | null, readyRows: any[] | null) {
  return { openPrs: prs ?? [], rows: readyRows ?? [] };
}

/**
 * @param prs the pull requests as read, or `null` when refused
 * @param otherScopes the other repositories' lists, each with its lanes read once
 */
function prsPlusOthers(prs: any[] | null, otherScopes: Parameters<typeof pullRequestsOfOthers>[0]): any[] | null {
  return prs === null ? null : [...prs, ...pullRequestsOfOthers(otherScopes)];
}

/**
 * @param waitReads the wait reads made ahead of the decision, or the refused `null`
 */
function waitFactsOf(waitReads: ReturnType<typeof waitReadsBeforeDecide>) {
  return waitReads?.facts ?? null;
}

/**
 * agent-org#1208: THE TICK WALL'S p50/p95 AND THE `tick-overran` WAKES OF THE LAST 24 h, from the cost file and the wake ledger the tick keeps beside each other. `null` is a cost
 * file that could not be read (a stated unknown, never a clean window); an unreadable ledger leaves the wakes "not read", never 0.
 */
function tickHealthNow(): TickHealth | null {
  const text = (path: string): string | null => {
    try {
      return readFileSync(path, "utf8");
    } catch {
      return null;
    }
  };
  const costText = text(stateEntryPath(TICK_COST_FILE));
  if (costText === null) return null;
  return tickHealthOf({ costText, ledgerText: text(stateEntryPath("wake-ledger")), now: Date.now() });
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
