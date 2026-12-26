// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: work-gate -- is there work for any session? One cheap read; a wake order per line when yes.
/**
 * This answers whether there is work and never who should take it: `wake.ts` owns that half, and `row-claim.ts` decides whether a row is yours.
 * It costs two `gh` calls, `gh pr list` with comments and files for the reviewers and one `gh issue list --label ready` with bodies for the engineers, so it can run every two minutes inside the rate limit.
 * The tick must stay a script and never a model turn: a model is woken only with the answer already in its prompt.
 */
import { spawnSync } from "node:child_process";
import { pathToFileURL, fileURLToPath } from "node:url";
import { realpathSync } from "node:fs";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { declaredClosedRows } from "./row-claim/file-overlap-rule.ts";
import { declaredGhAccount } from "./gh/gh-identity.ts";
import { repeatingLinesTick } from "./ticks/repeating-lines.ts";
import { readToolAgreement } from "./org-health/board-truth-and-access-readings.ts";
import { fileReleaseIncidents } from "./org-health/sweep-readings.ts";
import type { BoardSeen, HomeRead, OtherScopeRead, ReleaseSeen, RowPredicate, WaitReadsInput } from "./work-gate.types.ts";
import { machineryFlagOn } from "./org-health/fleet-build-readings.ts";
import type { CanaryState } from "./org-health/fleet-build-readings.ts";
import { stateEntryPath } from "./host/host-config.ts";
import { TICK_RECORD_FILE, readTickRecordState } from "./ticks/work-tick-health.ts";
import { tickHealthNow } from "./work-gate/tick-health-reading.ts";
import { readFlagSwitchesFor } from "./flags/flag-switch-ledger.ts";
import { readNodeStrips } from "./host/node-strips-types.ts";
import { liveClassRepeatIo, readClassRepeat } from "./failures/class-repeat.ts";
import { tapShadowReads } from "./readings/shadow-reads.ts";
import { holdersOf } from "./pulls/pr-hold-state.ts";
import { homeProjectDeclaration } from "./project/project-config.ts";
import { verifyCheckoutOf, withVerifyStamps } from "./specs/verify-stamp.ts";
import { readTrunkRed } from "./trunk/trunk-red.ts";
import { requiredWhenNeeded, ownerOfPr } from "./work-gate/pr-orders/pr-gate-readings.ts";
import { fileOutsideIdleTriage } from "./work-gate/pr-orders.ts";
import type { DecideInput, GateDecideArguments } from "./work-gate/tick/tick-decisions-and-flags/decide-orders.types.ts";
import { isPrOwnerRoutingFlagOn, ownerlessUnreached, outsideSessionPrFlagOn, blockerClearedReading, decide, exitPartial, homeRowsOf, labJobRecordsOrSay, markOutageReads, otherScopeTicks, outageThisTick, promotedWhenUnblocked, pullRequestsOfOthers, readArmingOf, readHostDrift, recordTickFailures, rowsOffBoardOrSay, withEjections, withStaleRefusals } from "./work-gate/tick/tick-decisions-and-flags.ts";
import { sessionPrOutsideNow } from "./work-gate/outside-session-pr.ts";
import { declaredIdentities, VERDICT_DELIVERY_FLAG } from "./review/review-trust.ts";
import { orgHealthTogether, readSweepFact, rulingOrdersNow, waitTickFacts } from "./work-gate/org-health.ts";
import { approvedUnqueuedNow } from "./pulls/approved-unqueued.ts";
import { recordRouteOutcomesOnHost } from "./work-gate/route-outcome-pass.ts";
import { quietOrgHealth } from "./work-gate/org-health-suppression.ts";
import { unparkOtherTrackers, unparkingWaits, withTrackerRows } from "./queue/unpark-satisfied.ts";
import { withWaitingEdges } from "./work-gate/pr-waits.ts";
import { withPrOwners, resolverDefectsOf } from "./work-gate/pr-owners.ts";
import { rowCallCountSignals, liveClaudeTurns, readWaitClearedAt } from "./work-gate/row-call-count-orders.ts";
import { performActions, reportWithheld } from "./work-gate/orders.ts";
import { chainWaitOrders } from "./work-gate/causes/org-health-chain-wait.ts";
import { authorFallbackTimes, holdForIncidentNow, startGithubStatus } from "./work-gate/causes/org-health-github-incident.ts";
import { deadMansSwitch, diskHeadroomTick } from "./work-gate/causes/org-health-host.ts";
import { withStalePrimaryNotice } from "./work-gate/causes/org-health-host-drift.ts";
import { blockingImpactOrders, fileResolverDefects } from "./work-gate/causes/org-health-resolver-defects.ts";
import { reviewerAuthTick } from "./work-gate/causes/org-health-reviewer-auth.ts";
import { baseTipWhenRed } from "./work-gate/causes/pr-checks.ts";
import { readReenqueueState } from "./work-gate/causes/pr-ejected.ts";
import { stampLookup, withEvidenceLabelAges, withPatchIds, withCheckMarkers } from "./work-gate/causes/pr-reviews.ts";
import { EXIT, defaultRun, draining, readPrs, releaseBehindNow, repositoryNow } from "./work-gate/reads/read-memo-and-exit.ts";
import { claimedCommentsForClock, readBranchPrsOfUnclaimed, readReadyRows, readRowBranches, eventUnreadForTick, rememberOtherScopesRead, primaryDue } from "./work-gate/reads.ts";
import { orgHealthSkipped, pacedUnread, primaryRefusedLanes, primaryUnread } from "./work-gate/pacing.ts";
import { answerGivenOrders, bareAnswerLabelOrders, closedAnswerRows, endedSessionLabels, liveWorkspaceLabels, rowsOwingAnswers, withAnswerLabel } from "./work-gate/causes/rows-answers.ts";
import { chairmanReadsRefused } from "./work-gate/causes/rows-chairman.ts";
import { offeredRefusalStreaks, partitionUnclaimed } from "./work-gate/causes/rows-claims.ts";
import { closedUnderHalfOrders } from "./work-gate/causes/rows-closed-under-half.ts";
import { queueEntryNoRunOrders } from "./work-gate/causes/queue-entry-no-run.ts";
import { epicRowsOf } from "./work-gate/causes/rows-epics.ts";
import { engineerShareReads } from "./work-gate/causes/rows-offer.ts";
import { boardingPortOf, claimStallsWithFacts, ghQueueTickOrSay, offerHierarchyNow, portOf, reportClearingDrops, settleCitedRepeatingLines, settleOffBoardRows, settleOverdueLists, withClosedClaims } from "./work-gate/tick.ts";
import { REVIEWER_STATE_DIR, comparablePrFiles, labelsOf, scopesOf } from "./work-gate/vocabulary.ts";
import { endGateSpan } from "./lib/test-runs/spawn-census.ts";
import { retrospectiveTick } from "./org-retro.ts";
import { holdHolderOrdersNow } from "./work-gate/causes/pr-holds.ts";
import { partitionFleetBatch } from "./work-gate/causes/rows-fleet-batch.ts";
import { repeatedOrdersTick } from "./ownership/order-verify.ts";
import { conflictingIdleNow, pullReadOf, verdictUndeliveredNow } from "./pulls/verdict-delivery.ts";
import { homeScopeOf, readLanesAfterOutageCheck, tickPacing } from "./work-gate/tick-lane-reads.ts";
import { stripClosedClaims } from "./work-gate/closed-claim-labels.ts";
import { readOpenRowFollowUps } from "./work-gate/row-follow-up-reads.ts";
import { cannotAskExit, tickLanes } from "./work-gate/tick-lane-outcomes.ts";
export { hostDriftOrders } from "./work-gate/host-drift-orders.ts";
export { readLanesAfterOutageCheck, readOtherScopes, tickPacing } from "./work-gate/tick-lane-reads.ts";
export { trackerReadings, readOpenRowFollowUps } from "./work-gate/row-follow-up-reads.ts";
export { cannotAskExit, tickLanes } from "./work-gate/tick-lane-outcomes.ts";
export { stripClosedClaims } from "./work-gate/closed-claim-labels.ts";









/**
 * #2161: the rows an open pull request DECLARES it closes -- the holders who have demonstrably acted.
 * `declaredClosedRows` is the parser B4 and B7 already share, so "this PR is the row's own work" means
 * one thing in all three places, and `Closes: none` and a malformed body both read as `[]` and so screen
 * nothing. It reads `prs` and not `comparablePrFiles`: that filter drops a PR whose file list is
 * truncated, which is right for an overlap comparison and would here silently withdraw the screen for
 * the largest pull requests -- the ones most likely to be a row's whole build.
 * #2493: a pull request carrying a `hold:` label does not count -- see the body.
 * A held pull request is a declared wait, not an act, so it closes no row.
 * A reference is read against the tracker the row is in, so `Closes a11ign/agent-org#806` names another tracker's row.
 * @param openPrs the open pull requests as read, or `null` when refused
 */
export function rowsWithOpenPr(openPrs: any[] | null): RowPredicate {
  const open = (openPrs ?? []).filter((pr) => holdersOf(labelsOf(pr)).length === 0);
  return (row) => open.some((pr) => declaredClosedRows(pr?.body, { prRepo: pr?.repo, trackerRepo: row.repoKey ? row.repo : undefined })
    .includes(Number(row.number)));
}

/**
 * `blockerClearedReading`'s orders alone, for every caller that has no use for what was dropped (`decide`: the drops are said by `main`, once).
 * @param readingArguments the arguments of `blockerClearedReading`, passed on unchanged
 */
export function blockerClearedOrders(...readingArguments: Parameters<typeof blockerClearedReading>) {
  return blockerClearedReading(...readingArguments).orders;
}

function main() {
  refuseUnknownFlags([], { entry: import.meta.url, command: "node packages/agent-org/src/work-gate.ts" });
  emitTick(readGateTick());
}

/**
 * The tick's reads and every decision made from them: `emitTick` turns the result into the orders the tick emits.
 * The GitHub status starts first, so its wall time overlaps the reads below rather than adding to them.
 * Disk headroom is read before any GitHub call, because a tick that cannot reach GitHub delivers nothing and the disk order must still be said.
 * Local git reads add no API call, so an exhausted pool cannot refuse them.
 * A refused read is never reported as quiet or healthy, so it is kept as `null` wherever a reader must tell it from an empty one.
 * The dead man's switch gets the raw refusal beside the coalesced list, because it must tell refused from empty.
 * Promotion comes before any cause reads the rows, so a promoted row is not offered as unpromoted.
 * The outside-pull-request triage runs after the refusal exit, so a refused read files nothing.
 * `eventUnread` is read before the memory is stamped, since a repository just read would otherwise look dropped.
 * The arming read comes before the decision arguments, because ejected pull requests are stamped onto `prs` and leave the unarmed list.
 * `required` is named rather than called twice, because `requiredWhenNeeded` makes a `gh` call whenever anything is red.
 * `homeRowsOf` is passed so that a pull request in another repository is owned by the worker its branch names.
 * `main` is at its line limit, so the reads are in this function and the orders in `emitTick`.
 */
function readGateTick() {
  const first = readFirstLanes();
  const home = readHomeLanes();
  const waits = readWaitState({ ...first, ...home });
  const rowLanes = readOpenRowsOf({ ...first, ...home });
  const followUps = readFollowUpsOf(rowLanes);
  const lanes = { ...first, ...home, ...waits, ...rowLanes, ...followUps, ...readTrackerRows({ ...rowLanes, ...followUps }) };
  const decided = decideTick(lanes);
  const others = readOtherTicks({ ...lanes, ...decided });
  return { ...lanes, ...decided, others, ...performTickOrders({ ...lanes, ...decided, others }) };
}

type FirstAndHome = ReturnType<typeof readFirstLanes> & ReturnType<typeof readHomeLanes>;
type GateLanes = FirstAndHome & ReturnType<typeof readWaitState> & ReturnType<typeof readOpenRowsOf> & ReturnType<typeof readFollowUpsOf> & ReturnType<typeof readTrackerRows>;
type DecideLanes = GateLanes & {
  offBoard: ReturnType<typeof rowsOffBoardOrSay>; primaryDrift: ReturnType<typeof readPrimaryDriftNow>; required: ReturnType<typeof requiredWhenNeeded>;
  baseTip: ReturnType<typeof baseTipWhenRed>; armingSplit: ReturnType<typeof readArmingOf>;
};

function readFirstLanes() {
  const githubStatus = endGateSpan("startup", startGithubStatus());
  const diskOrders = endGateSpan("diskHeadroom", diskHeadroomTick()); endGateSpan("ghQueue", ghQueueTickOrSay());
  const prs = endGateSpan("readPrs", readPrs());
  const readyRows = endGateSpan("readReadyRows", readReadyRows());
  const cannotAsk = cannotAskExit({ prs, readyRows, identity: () => declaredGhAccount() });
  if (cannotAsk !== null) process.exit(cannotAsk);
  fileOutsideIdleTriage(prs ?? [], { declared: declaredIdentities(), nowMs: Date.now(), run: defaultRun, log: (line) => process.stderr.write(line), enabled: isPrOwnerRoutingFlagOn() });
  return { githubStatus, diskOrders, prs, readyRows };
}

function readHomeLanes() {
  const pacing = endGateSpan("pacing", tickPacing());
  const declaredOthers = scopesOf([homeProjectDeclaration()]).filter((scope) => scope.key !== "");
  const primaryRead = primaryDue(defaultRun, homeScopeOf());
  const { promotableRows, chairmanBlocked, openRowsRead, otherScopes } = readLanesAfterOutageCheck(); endGateSpan("readLanes");
  const eventUnread = eventUnreadForTick(pacing, { run: defaultRun, scopes: declaredOthers });
  rememberHomeRead({ primaryRead, promotableRows, chairmanBlocked, openRowsRead, otherScopes });
  return { pacing, declaredOthers, primaryRead, promotableRows, chairmanBlocked, openRowsRead, otherScopes, eventUnread };
}

function readWaitState({ prs, otherScopes, openRowsRead, chairmanBlocked, pacing, primaryRead, eventUnread, declaredOthers }: FirstAndHome) {
  const pacedSkips = [{ refused: pacedUnread(pacing, { others: declaredOthers.length > 0 }) }, { refused: primaryUnread(pacing, { primaryRead }) }, { refused: eventUnread }];
  const reenqueueState = readReenqueueState();
  const waitReads = endGateSpan("waitReads", waitReadsBeforeDecide({ prs, otherScopes, openRowsRead, state: reenqueueState }));
  unparkOtherTrackersNow(reenqueueState, otherScopes, waitReads);
  const unreadChairmanRows = endGateSpan("chairmanReads", chairmanReadsRefused(chairmanBlocked ?? []));
  sayUnreadChairmanRows(unreadChairmanRows);
  return { pacedSkips, reenqueueState, waitReads };
}

function readOpenRowsOf({ prs, readyRows, otherScopes, openRowsRead }: FirstAndHome) {
  const { openPrs, rows } = coalescedLanes(prs, readyRows);
  const prFiles = endGateSpan("prFiles", comparablePrFiles([...openPrs, ...pullRequestsOfOthers(otherScopes)]));
  const drain = draining();
  const allOpen = endGateSpan("promoted", promotedWhenUnblocked(openRowsRead ?? []));
  return { openPrs, rows, prFiles, drain, allOpen };
}

function readFollowUpsOf({ allOpen }: ReturnType<typeof readOpenRowsOf>) {
  const { claimedComments, closedRows, closings, closedClaims, closedClaimLabels, agents: herdrListing } = readOpenRowFollowUps(allOpen); endGateSpan("followUps");
  const strippedClosedClaims = stripClosedClaims(closedClaimLabels); endGateSpan("stripClosedClaims");
  recordRouteOutcomesOnHost({ listed: closedClaimLabels !== null, gh: defaultRun }); endGateSpan("routeOutcomes");
  return { claimedComments, closedRows, closings, closedClaims, herdrListing, strippedClosedClaims };
}

function readTrackerRows({ rows, allOpen }: ReturnType<typeof readOpenRowsOf>) {
  const offerHierarchy = endGateSpan("offerHierarchy", offerHierarchyNow(rows, allOpen));
  const rowBranches = endGateSpan("rowBranches", readRowBranches()), branchPrs = endGateSpan("branchPrs", readBranchPrsOfUnclaimed(rows, rowBranches));
  return { offerHierarchy, rowBranches, branchPrs };
}

function decideTick(lanes: GateLanes) {
  const pools: import("./org-health/claim-and-tick-readings.types.ts").PoolReading[] = [];
  const offBoard = rowsOffBoardOrSay(undefined, pools), primaryDrift = readPrimaryDriftNow(); endGateSpan("offBoard+primaryDrift");
  const required = endGateSpan("required", requiredWhenNeeded(lanes.openPrs));
  const baseTip = endGateSpan("baseTip", baseTipWhenRed(lanes.openPrs)), armingSplit = endGateSpan("arming", readArmingOf(lanes.openPrs, required));
  const settled: DecideLanes = { ...lanes, offBoard, primaryDrift, required, baseTip, armingSplit };
  const decideArguments = { primaryDrift, primaryPaced: !settled.primaryRead, prs: withPrReads(settled),
    ...decideRowArguments(settled), ...decideClaimArguments(settled), ...decideHostArguments(settled) };
  const decided = endGateSpan("decide", withStalePrimaryNotice(decideAndTap(decideArguments), primaryDrift ?? undefined));
  return { pools, offBoard, primaryDrift, required, baseTip, armingSplit, decideArgs: decideArguments, decided };
}

function withPrReads({ openPrs, allOpen, required, armingSplit }: Pick<DecideLanes, "openPrs" | "allOpen" | "required" | "armingSplit">) {
  const checked = withCheckMarkers(openPrs, defaultRun, required);
  const patched = endGateSpan("withPatchIds", withPatchIds(checked, defaultRun, required));
  const aged = endGateSpan("withEvidenceLabelAges", withEvidenceLabelAges(patched));
  const owned = endGateSpan("withPrOwners", withPrOwners(aged, allOpen, { stampOf: stampLookup(), io: { agents: liveWorkspaceLabels, ended: endedSessionLabels } }));
  const waited = endGateSpan("withWaitingEdges", withWaitingEdges(owned, allOpen, { directory: REVIEWER_STATE_DIR }));
  const ejected = endGateSpan("withEjections", withEjections(waited, armingSplit?.ejections));
  const stamped = endGateSpan("withVerifyStamps", withVerifyStamps(ejected, { checkout: verifyCheckoutOf("") }));
  return endGateSpan("withStaleRefusals", withStaleRefusals(stamped, required));
}

function decideRowArguments(lanes: DecideLanes) {
  const { allOpen, openPrs, closedRows, claimedComments } = lanes;
  return { readyRows: lanes.rows, promotableRows: lanes.promotableRows ?? [], chairmanBlocked: lanes.chairmanBlocked ?? [], prFiles: lanes.prFiles, drain: lanes.drain,
    required: lanes.required, baseTip: lanes.baseTip, waitFacts: lanes.waitReads?.facts ?? null, epics: epicRowsOf(allOpen),
    answerOwed: rowsOwingAnswers({ openRows: allOpen, openPrs, closedRows: closedAnswerRows(closedRows) }),
    openRows: allOpen, claimedComments: claimedComments ?? [] };
}

function decideClaimArguments(lanes: DecideLanes) {
  return { ...endGateSpan("claimStalls", withClosedClaims(claimStallsWithFacts(lanes.openRowsRead, lanes.claimedComments, { prs: lanes.prs, otherScopes: lanes.otherScopes, seams: { openRowsPaced: !lanes.primaryRead }, waitFacts: lanes.waitReads?.facts ?? undefined }), lanes.closedClaims)),
    unarmed: lanes.armingSplit === null ? null : lanes.armingSplit.unarmed, rowBranches: lanes.rowBranches, branchPrs: lanes.branchPrs,
    claimRefusals: endGateSpan("claimRefusals", offeredRefusalStreaks(lanes.rows, lanes.prFiles, { rowBranches: lanes.rowBranches ?? undefined, branchPrs: lanes.branchPrs ?? undefined, openRows: lanes.allOpen, chairmanRows: lanes.offerHierarchy.chairmanRows })),
    offerHierarchy: lanes.offerHierarchy };
}

function decideHostArguments(lanes: DecideLanes) {
  return { hostDrift: endGateSpan("hostDrift", readHostDrift()), closings: lanes.closings, trunkRed: endGateSpan("trunkRed", readTrunkRed()),
    offBoard: endGateSpan("settleOffBoard", settleOffBoardRows(lanes.offBoard, { openRows: lanes.allOpen, portFor: boardingPortOf })),
    callCountSignals: endGateSpan("callCountSignals", rowCallCountSignals(lanes.allOpen, liveClaudeTurns(), { claimedComments: lanes.claimedComments ?? undefined, waitClearedAt: readWaitClearedAt })),
    bareAnswerLabels: endGateSpan("bareAnswerLabels", bareAnswerLabelOrders(withAnswerLabel([...lanes.allOpen, ...lanes.openPrs]), defaultRun, Date.now())),
    answerGiven: endGateSpan("answerGiven", answerGivenOrders({ openRows: lanes.allOpen })), labJobs: endGateSpan("labJobs", labJobRecordsOrSay()),
    ...endGateSpan("engineerShare", engineerShareReads(lanes.allOpen)) };
}

function readOtherTicks(lanes: GateLanes & ReturnType<typeof decideTick>) {
  const { drain, otherScopes, openPrs, allOpen, decideArgs } = lanes;
  const others = endGateSpan("otherScopes", otherScopeTicks({ drain, home: homeRowsOf(allOpen) }, otherScopes, openPrs));
  endGateSpan("tickFailures", recordTickFailures({ trunkRed: decideArgs.trunkRed, keyedTrunkReds: others.map((tick) => ({ repo: tick.repo, red: tick.trunkRed })), prs: decideArgs.prs }));
  endGateSpan("resolverDefects", fileResolverDefects([...resolverDefectsOf(decideArgs.prs, allOpen), ...others.flatMap((tick) => tick.defects)]));
  return others;
}

function performTickOrders(lanes: GateLanes & ReturnType<typeof decideTick> & { others: ReturnType<typeof readOtherTicks> }) {
  const outageNow = outageThisTick({ prs: lanes.prs, readyRows: lanes.readyRows, promotableRows: lanes.promotableRows, chairmanBlocked: lanes.chairmanBlocked, openRows: lanes.openRowsRead, claimedComments: lanes.claimedComments, offBoard: lanes.offBoard, others: lanes.others, primaryRead: lanes.primaryRead });
  const incident = endGateSpan("incident", holdForIncidentNow(lanes.githubStatus, [...lanes.decided, ...lanes.others.flatMap((tick) => tick.orders)], { prs: [...lanes.openPrs, ...pullRequestsOfOthers(lanes.otherScopes)], required: lanes.required }));
  const { delivered: orders, performed: performedOnPrs } = endGateSpan("performActions", performActions(markOutageReads(incident.orders, { outage: outageNow })));
  return { incident, orders, performedOnPrs };
}

/**
 * #2849: `decide`, with the call RECORDED for the shadow-window runner (#2846): the arguments it was given and its RAW return, before
 * `withStalePrimaryNotice`. A helper rather than three lines in `main`, which is at its physical-line limit. DORMANT unless
 * `<stateDir>/shadow-window-open` exists, and a failed write is a stderr line, never a different tick (`shadow-reads.ts`).
 * @param decideArguments the arguments `decide` is given, recorded for the shadow runner
 */
function decideAndTap(decideArguments: GateDecideArguments): ReturnType<typeof decide> {
  const input = decideInputOf(decideArguments), orders = decide(input);
  tapShadowReads({ args: decideArguments, orders, stateDir: REVIEWER_STATE_DIR });
  reportClearingDrops(input);
  return orders;
}

/**
 * The gate's arguments with each `null` reading left out, as `decide` takes them; the shadow record keeps the `null`s.
 * @param decideArguments the arguments the gate built for one tick
 */
function decideInputOf(decideArguments: GateDecideArguments): DecideInput {
  const { required, unarmed, hostDrift, primaryDrift, closings, baseTip, offBoard, labJobs, waitFacts, rowBranches, branchPrs } = decideArguments;
  return { ...decideArguments, required: required ?? undefined, unarmed: unarmed ?? undefined, hostDrift: hostDrift ?? undefined, primaryDrift: primaryDrift ?? undefined,
    closings: closings ?? undefined, baseTip: baseTip ?? undefined, offBoard: offBoard ?? undefined, labJobs: labJobs ?? undefined, waitFacts: waitFacts ?? undefined, rowBranches: rowBranches ?? undefined, branchPrs: branchPrs ?? undefined };
}

/**
 * #1075: THE WAIT READ, ONCE, AHEAD OF THE DECISION -- so `partitionUnclaimed` can shelve a ready row whose body names a condition not yet true. `orgHealthNow`
 * takes this SAME read as its `readWaits` (below), so the gate makes the wait reads it always made, only earlier. A refused list is `null`, and the offer fails open.
 * @param given the lanes the wait reads are made from
 * @param given.prs the pull requests as read, or `null` when refused
 * @param given.otherScopes the other repositories' lists, each with its lanes read once
 * @param given.openRowsRead the open rows as read, or `null` when refused
 * @param given.state the reenqueue state, from which the other trackers' rows are read
 */
function waitReadsBeforeDecide({ prs, otherScopes, openRowsRead, state }: WaitReadsInput) {
  return waitTickFacts({ prsRead: prs === null ? null : [...prs, ...pullRequestsOfOthers(otherScopes)], openRowsRead: withTrackerRows(openRowsRead, otherScopes, state), now: Date.now() });
}

/**
 * `update-primary.ts --drift` -- SPAWNED, like `readHostDrift`, so the gate and `primary:update` read one question with one
 * reader and the gate's import closure does not grow. `null` for every unreadable case (a spawn that failed, a non-zero exit,
 * unparseable output, `asked: false`), which is silence and never a clean primary.
 */
function readPrimaryDriftNow(): import("./update-primary.types.ts").PrimaryDrift | null {
  const run = spawnSync(process.execPath, [fileURLToPath(new URL("./update-primary.ts", import.meta.url)), "--drift"], { encoding: "utf8" });
  if (run.status !== 0 || typeof run.stdout !== "string") return null;
  return primaryDriftOf(run.stdout);
}

function primaryDriftOf(stdout: string): import("./update-primary.types.ts").PrimaryDrift | null {
  try {
    const parsed = JSON.parse(stdout);
    return parsed?.asked === true && parsed.drift ? parsed.drift : null;
  } catch {
    return null;
  }
}

/**
 * The tick's orders: the ones it has, the org-health and reenqueue checks it runs, and the exit code for what it did.
 * The exit code counts performed work as work, so a draft marked ready or a closed row's labels taken off never reads as an idle org.
 * `shelvedHere` is computed once, so the count and the withheld report cannot disagree.
 * Each keyed tracker's rows are kept by repository, because a shelved row's bare number may belong to any of them.
 * The withheld report takes both shelvings, because a row that leaves a set silently is the defect both filters exist to fix.
 * The disk orders go first, because `wake` delivers in order and a full disk can end the tick partway through.
 * Holder checks run before the dead man's switch, since a repeating line or a stuck org is something found.
 * The dead man's switch runs after the other orders are built and reads them, so a once-a-day offer must not mask a stall.
 * `quietOrgHealth` runs last, so a stuck org that found something is not a quiet org, even when `ceo` is not woken.
 * An unset release or board count reaches the canary as unknown, never as zero.
 * `approvedUnqueuedNow` never throws and adds no order.
 * A `null` row list in `closedUnderHalfOrders` is a refused read and says nothing.
 * @param tick the tick's reads and decisions, as `readGateTick` returns them
 */
function emitTick(tick: ReturnType<typeof readGateTick>) {
  tick.orders.push(...tick.incident.signal);
  const shelvedHere = shelvedRowsOf(tick);
  tick.orders.push(...rowOrdersOf(tick, shelvedHere));
  const holder = holderOrdersOf(tick);
  tick.orders.push(...holder.orders);
  const lanes = tickLanesOf(tick, holder);
  endGateSpan("approvedUnqueued", approvedUnqueuedNow({ prs: prsPlusOthers(tick.prs, tick.otherScopes), repos: homeProjectDeclaration().tracker.map((t) => t.repo), repo: repositoryNow(), stateDir: REVIEWER_STATE_DIR, run: defaultRun }));
  tick.orders.unshift(...tick.diskOrders);
  tick.orders.push(...endGateSpan("repeatedOrders", repeatedOrdersTick()));
  emitOrders(tick, lanes, shelvedHere);
}

function shelvedRowsOf(tick: ReturnType<typeof readGateTick>) {
  return partitionUnclaimed(tick.rows, tick.prFiles, { rowBranches: tick.rowBranches ?? undefined, branchPrs: tick.branchPrs ?? undefined, openRows: tick.allOpen, chairmanRows: tick.offerHierarchy.chairmanRows, waitFacts: waitFactsOf(tick.waitReads) }).blocked;
}

function rowOrdersOf(tick: ReturnType<typeof readGateTick>, shelvedHere: ReturnType<typeof shelvedRowsOf>) {
  const { otherScopes, openPrs, allOpen, openRowsRead, others } = tick;
  const keyedTrackers = otherScopes.flatMap(({ scope, read }) => (scope.tracker === null ? [] : [[scope.tracker.repo, read.openRows ?? []] as const]));
  const shelvedElsewhere = others.flatMap((other, at) => other.blocked.map((row) => ({ ...row, repo: otherScopes[at].scope.tracker?.repo })));
  return [
    ...endGateSpan("blockingImpact", blockingImpactOrders({ shelved: [...shelvedHere, ...shelvedElsewhere], openRows: allOpen, trackers: Object.fromEntries(keyedTrackers), prs: [...openPrs, ...pullRequestsOfOthers(otherScopes)], stateDir: REVIEWER_STATE_DIR })),
    ...endGateSpan("chainWait", chainWaitOrders({ prs: [...openPrs, ...pullRequestsOfOthers(otherScopes)], rows: allOpen, stateDir: REVIEWER_STATE_DIR, state: readReenqueueState(), now: Date.now(), log: (line) => process.stderr.write(line) })),
    ...endGateSpan("closedUnderHalf", closedUnderHalfOrders({ prs: [...openPrs, ...pullRequestsOfOthers(otherScopes)], homeRepo: repositoryNow(), stateDir: REVIEWER_STATE_DIR, state: readReenqueueState(), log: (line) => process.stderr.write(line),
      trackers: [{ repo: repositoryNow(), rows: openRowsRead }, ...otherScopes.flatMap(({ scope, read }) => (scope.tracker === null ? [] : { repo: scope.tracker.repo, rows: read.openRows }))] })),
    ...endGateSpan("queueEntryNoRun", queueEntryNoRunOrders({ prs: [...openPrs, ...pullRequestsOfOthers(otherScopes)], scope: repositoryNow(), run: defaultRun, state: readReenqueueState(), stateDir: REVIEWER_STATE_DIR, now: Date.now(), log: (line) => process.stderr.write(line) })),
  ];
}

function holderOrdersOf(tick: ReturnType<typeof readGateTick>) {
  const sides = holderSidesOf(tick);
  const orders = [
    ...endGateSpan("reviewerAuth", reviewerAuthTick({ orders: tick.orders })),
    ...endGateSpan("repeatingLines", repeatingLinesTick({ settle: (groups) => settleCitedRepeatingLines(groups, { openRows: [...(tick.openRowsRead ?? []), ...tick.otherScopes.flatMap(({ read }) => read.openRows ?? [])], portFor: portOf }) })),
    ...orgHealthOrdersOf(tick, sides),
    ...endGateSpan("rulingOrders", rulingOrdersNow({ prsRead: tick.prs, openRowsRead: tick.openRowsRead, now: Date.now() })),
    ...holdHolderOrdersNow({ prs: tick.prs === null ? null : [...tick.prs, ...pullRequestsOfOthers(tick.otherScopes)] }),
  ];
  endGateSpan("holdHolders");
  return { orders, ...sides };
}

function holderSidesOf(tick: ReturnType<typeof readGateTick>) {
  const sessionPrOutsideOn = outsideSessionPrFlagOn({ asked: undefined }, () => tick.reenqueueState);
  const sessionPrNamed = sessionPrOutsideNow({ on: sessionPrOutsideOn, prs: tick.prs, declared: declaredIdentities() });
  const releaseSeen: ReleaseSeen = { runs: null };
  const boardSeen: BoardSeen = { offers: null };
  return { sessionPrOutsideOn, sessionPrNamed, releaseSeen, boardSeen };
}

function orgHealthOrdersOf(tick: ReturnType<typeof readGateTick>, sides: ReturnType<typeof holderSidesOf>) {
  const { prs, otherScopes, readyRows, openRowsRead, allOpen, claimedComments, decideArgs, decided, incident, pools } = tick;
  return endGateSpan("orgHealth", orgHealthSkipped(tick.pacing, { primaryRead: tick.primaryRead }) ? [] : orgHealthTogether({ prsRead: prs, keyedPrsRead: pullRequestsOfOthers(otherScopes), readyRead: readyRows, openRowsRead, claimedComments: claimedCommentsForClock(allOpen, claimedComments), decideArgs, decided, held: incident.held, pools }, { readToolAgreement, readNodeStrips,
    raiseReleaseIncidents: (reads) => { fileReleaseIncidents(reads, { run: defaultRun, tracker: repositoryNow() }); },
    readClassRepeat: () => readClassRepeat(defaultRun, repositoryNow(), liveClassRepeatIo()), readReleaseBehind: releaseBehindNow, readFlagSwitches: readFlagSwitchesFor(tick.openRowsRead), readTickRecord: () => readTickRecordState(stateEntryPath(TICK_RECORD_FILE)), readTickHealth: tickHealthNow, readSweeps: readSweepFact, readWaits: unparkingWaits(() => tick.waitReads, { run: defaultRun }), readSessionPrOutside: () => ({ enabled: sides.sessionPrOutsideOn, prs: sides.sessionPrNamed === null ? null : sides.sessionPrNamed.map((pr) => ({ ...pr, since: tick.reenqueueState.memo[`outside:${pr.number}`] ?? Date.now() })) }) },
    orgHealthClockOf(sides, tick)));
}

function orgHealthClockOf(sides: ReturnType<typeof holderSidesOf>, { openRowsRead, allOpen, claimedComments }: ReturnType<typeof readGateTick>): Parameters<typeof orgHealthTogether>[2] {
  const { releaseSeen, boardSeen } = sides;
  return {
    repo: repositoryNow(), openRowsRead, claimedComments: claimedCommentsForClock(allOpen, claimedComments), now: Date.now(),
    onReleaseRuns: (runs) => {
      releaseSeen.runs = runs;
    },
    onBoardTruthOffers: (count) => {
      boardSeen.offers = count;
    },
  };
}

function tickLanesOf(tick: ReturnType<typeof readGateTick>, holder: ReturnType<typeof holderOrdersOf>) {
  const verdictDeliveryOn = machineryFlagOn(tick.reenqueueState, VERDICT_DELIVERY_FLAG);
  const repository = repositoryNow();
  const lanes = tickLanes({ prs: tick.prs, readyRows: tick.readyRows, others: tick.others, pacedSkips: tick.pacedSkips, primaryRefused: primaryRefusedLanes({ promotableRows: tick.promotableRows, chairmanBlocked: tick.chairmanBlocked, openRowsRead: tick.openRowsRead }, { primaryRead: tick.primaryRead }), unarmed: tick.armingSplit === null ? null : tick.armingSplit.unarmed, releaseRuns: holder.releaseSeen.runs ?? null, boardTruthOffers: holder.boardSeen.offers ?? null, suppressions: tick.incident.suppressions, stranded: tick.armingSplit?.stranded ?? [], ownerless: ownerlessUnreached(tick.prs, tick.required), authorFallbacks: authorFallbackTimes(), sessionPrOutside: holder.sessionPrNamed === null ? null : holder.sessionPrNamed.map((pr) => pr.number), conflictingIdle: conflictingIdleNow({ on: verdictDeliveryOn, prs: tick.prs, agents: tick.herdrListing, ownerOf: ownerOfPr }), verdictUndelivered: verdictUndeliveredNow({ on: verdictDeliveryOn, dir: REVIEWER_STATE_DIR, pull: pullReadOf(defaultRun, repository) }), ejectedNetwork: tick.armingSplit === null ? null : tick.armingSplit.networkNotRequeued.flatMap((ejection) => (ejection.at === null ? [] : [ejection.at])) });
  tick.orders.push(...lanes.orders);
  endGateSpan("machineryCanary");
  return lanes;
}

function emitOrders(tick: ReturnType<typeof readGateTick>, lanes: ReturnType<typeof tickLanes>, shelvedHere: ReturnType<typeof shelvedRowsOf>) {
  const performed = tick.performedOnPrs + tick.strippedClosedClaims;
  const { openRowsRead } = tick;
  tick.orders.push(...deadMansSwitch({ orders: tick.orders, drain: tick.drain, performed, openRows: openRowsRead, agents: tick.herdrListing ?? undefined }), ...retrospectiveTick());
  endGateSpan("deadMansSwitch+retrospective");
  const emitted = quietOrgHealth(settleOverdueLists(tick.orders, { portFor: portOf }), { dir: REVIEWER_STATE_DIR });
  endGateSpan("settleOrders");
  for (const order of emitted) process.stdout.write(`${JSON.stringify(order)}\n`);

  endGateSpan("reportWithheld", reportWithheld({ drain: tick.drain, blocked: [...shelvedHere, ...partitionFleetBatch(tick.allOpen).waiting, ...tick.others.flatMap((other) => other.blocked)] }));

  exitAfterEmitting(lanes, emitted.length, performed);
}

function exitAfterEmitting(lanes: ReturnType<typeof tickLanes>, emittedCount: number, performed: number): never {
  const { unread, refused, paced } = lanes;
  if (unread.length > 0) exitPartial({ refused, paced }, emittedCount);
  process.exit(emittedCount > 0 || performed > 0 ? EXIT.WORK : EXIT.QUIET);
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
function rememberHomeRead({ primaryRead, promotableRows, chairmanBlocked, openRowsRead, otherScopes }: HomeRead) {
  const isHomeRead = primaryRead && promotableRows !== null && chairmanBlocked !== null && openRowsRead !== null;
  rememberOtherScopesRead(otherScopes, isHomeRead ? (homeScopeOf()?.key ?? null) : null);
}

/**
 * (#5177) unparks the other trackers' parked rows, which `otherScopeTicks` ticks but the home seam never reads; flag `rows.autoUnpark` in `machinery-canary.json` (not project.json), default OFF.
 * @param reenqueueState the reenqueue state the flag is read from
 * @param otherScopes the other repositories' lists, each with its lanes read once
 * @param waitReads the wait reads made ahead of the decision, or the refused `null`
 */
function unparkOtherTrackersNow(reenqueueState: CanaryState, otherScopes: OtherScopeRead[], waitReads: ReturnType<typeof waitReadsBeforeDecide>) {
  unparkOtherTrackers({ state: reenqueueState, scopes: otherScopes.flatMap(({ scope, read }) => (scope.tracker === null ? [] : { repo: scope.tracker.repo, rows: read.openRows })), facts: waitReads?.facts ?? null, now: Date.now(), run: defaultRun, log: (line) => process.stderr.write(line) });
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
 * @param waitReads the wait reads made ahead of the decision, or the refused `null`; the facts are left out when the read was refused
 */
function waitFactsOf(waitReads: ReturnType<typeof waitReadsBeforeDecide>) {
  return waitReads?.facts ?? undefined;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
