// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: work-gate -- is there work for any session? One cheap read; a wake order per line when yes.
/**
 * This answers whether there is work and never who should take it: `wake.ts` owns that half, and `row-claim.ts` decides whether a row is yours.
 * It costs two `gh` calls, `gh pr list` with comments and files for the reviewers and one `gh issue list --label ready` with bodies for the engineers, so it can run every two minutes inside the rate limit.
 * The tick must stay a script and never a model turn: a model is woken only with the answer already in its prompt.
 */
import { spawnSync } from "node:child_process";
import { pathToFileURL, fileURLToPath } from "node:url";
import { readFileSync, realpathSync } from "node:fs";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { CLAIM_LABEL } from "./claims/claim-labels.ts";
import { declaredClosedRows } from "./row-claim/file-overlap-rule.ts";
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
import { holdersOf } from "./pr-hold-state.ts";
import { homeProjectDeclaration } from "./project-config.ts";
import { verifyCheckoutOf, withVerifyStamps } from "./verify-stamp.ts";
import { readTrunkRed } from "./trunk-red.ts";
import { requiredWhenNeeded, ownerOfPr } from "./work-gate/pr-orders/pr-gate-readings.ts";
import { fileOutsideIdleTriage } from "./work-gate/pr-orders.ts";
import { prOwnerRoutingFlagOn, ownerlessUnreached, outsideSessionPrFlagOn } from "./work-gate/tick/tick-decisions-and-flags.ts";
import { sessionPrOutsideNow } from "./work-gate/outside-session-pr.ts";
import { declaredIdentities, VERDICT_DELIVERY_FLAG } from "./review/review-trust.ts";
import { orgHealthTogether, readSweepFact, rulingOrdersNow, waitTickFacts } from "./work-gate/org-health.ts";
import { approvedUnqueuedNow } from "./approved-unqueued.ts";
import { recordRouteOutcomesOnHost } from "./work-gate/route-outcome-pass.ts";
import { quietOrgHealth } from "./work-gate/org-health-suppression.ts";
import { unparkOtherTrackers, unparkingWaits, withTrackerRows } from "./unpark-satisfied.ts";
import { withWaitingEdges } from "./work-gate/pr-waits.ts";
import { withPrOwners, resolverDefectsOf } from "./work-gate/pr-owners.ts";
import { rowCallCountSignals, liveClaudeTurns, readWaitClearedAt } from "./work-gate/row-call-count-orders.ts";
import { readAgents } from "./herdr-agents.ts";
import { stripClaimLabelsVia } from "./claims/claim-label-strip.ts";
import { performActions, reportWithheld } from "./work-gate/orders.ts";
import { chainWaitOrders } from "./work-gate/causes/org-health-chain-wait.ts";
import { authorFallbackTimes, holdForIncidentNow, machineryCanaryNow, startGithubStatus } from "./work-gate/causes/org-health-github-incident.ts";
import { cannotAskReport, deadMansSwitch, diskHeadroomTick } from "./work-gate/causes/org-health-host.ts";
import { HOST_DRIFT_SESSION, withStalePrimaryNotice } from "./work-gate/causes/org-health-host-drift.ts";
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
import { readRecentlyClosed, unclaimedClearings } from "./work-gate/causes/rows-blocker-cleared.ts";
import { chairmanReadsRefused } from "./work-gate/causes/rows-chairman.ts";
import { offeredRefusalStreaks, partitionUnclaimed } from "./work-gate/causes/rows-claims.ts";
import { closedClaimDebris, closedClaimLabelsWhenListed } from "./work-gate/causes/rows-claims-closed.ts";
import { closedUnderHalfOrders } from "./work-gate/causes/rows-closed-under-half.ts";
import { queueEntryNoRunOrders } from "./work-gate/causes/queue-entry-no-run.ts";
import { epicRowsOf } from "./work-gate/causes/rows-epics.ts";
import { partitionFleetBatch } from "./work-gate/causes/rows-fleet-batch.ts";
import { engineerShareReads } from "./work-gate/causes/rows-offer.ts";
import { anyBlockerClearingCandidate, blockerClearedReading, decide, exitPartial, homeRowsOf, labJobRecordsOrSay, markOutageReads, otherScopeTicks, outageThisTick, promotedWhenUnblocked, pullRequestsOfOthers, readArmingOf, readHostDrift, readLanes, recordTickFailures, rowsOffBoardOrSay, unreadLanes, withEjections, withStaleRefusals } from "./work-gate/tick/tick-decisions-and-flags.ts";
import { boardingPortOf, claimStallsWithFacts, closedClaimsWhenWorkerListed, ghQueueTickOrSay, offerHierarchyNow, portOf, readChairmanPriorityOfOffer, readTrackerLanes, reportClearingDrops, settleCitedRepeatingLines, settleOffBoardRows, settleOverdueLists, withClosedClaims } from "./work-gate/tick.ts";
import { REVIEWER_STATE_DIR, type Scope, comparablePrFiles, labelsOf, scopesOf } from "./work-gate/vocabulary.ts";
import { endGateSpan } from "./lib/spawn-census.ts";
import { repeatedOrdersTick } from "./order-verify.ts";
import { conflictingIdleNow, pullReadOf, verdictUndeliveredNow } from "./verdict-delivery.ts";

/**
 * THE HOST WENT STALE ON A MERGE AND NOTHING IN THIS ORG FOUND OUT -- #2174.
 *
 * The shipped units are COPIES, not symlinks (`host-units.ts` says so in its own header and explains
 * why), so every merge touching `packages/agent-org/host/` makes the agent host stale the instant it
 * lands and changes nothing on the host. The only instrument that can see it is `pnpm run host:check`,
 * and until this cause NOTHING CALLED IT -- one file in `packages/agent-org/src` and the whole of
 * `.github/workflows` mentioned the drift reader, and that file was the one defining it.
 *
 * THREE INSTANCES IN 24 HOURS, and the third had a consequence. #2003's comment-only diff to
 * `a11ign-work-tick.service` left the host stale overnight, found only because somebody ran `host:check`
 * by hand. #2144 (#1998) merged 2026-09-23T14:04:06Z changing the board unit's `ExecStart`; eight hours
 * later the service manager still loaded the pre-#1998 program, and it would have dispatched the 06:10Z
 * board edition from 31 lines of untracked bash whose entire deliverable was that it stop being that
 * (#2173). A merge that changes nothing on the host is, from inside this org, indistinguishable from a
 * merge that worked.
 *
 * THE GATE IS ALREADY STANDING IN THE RIGHT PLACE, which is the whole reason this is cheap.
 * `a11ign-work-tick.service` runs on the agent host every two minutes with `pnpm run primary:update` as
 * its `ExecStartPre`, so the tick reads a checkout at most one tick behind `main` FROM the one machine
 * that can also read `~/.config/systemd/user`. Both sides of the comparison are already under its hand.
 * It spends NO API pool -- a `readdir`, some `readFileSync` and one `systemctl` spawn per shipped timer,
 * never a `gh` call -- so it does not touch the two-call budget the gate's whole design rests on.
 * MEASURED on this host, `hostUnitDrift({})` five runs: 78.0, 77.5, 83.3, 85.1, 81.5 ms, mean 81.1 ms.
 * At 720 ticks a day that is 58 seconds of CPU a day, against the 2.07s the same unit's `primary:update`
 * already costs per tick when there is nothing to do -- about 4% of a step the tick already pays for.
 * Not material, so nothing is short-circuited; measured first, which is what constraint 5 asked.
 *
 * DETECT AND WAKE, NEVER AUTO-INSTALL -- ruled on the row so review does not re-litigate it, and the
 * shipped code holds it: this function returns ORDERS and calls nothing. The tick COULD run
 * `host:install` itself and must not, because `hostUnitsInstall`'s removal loop deletes every installed
 * `a11ign-*` unit the tree does not ship, and this org has twice been one command away from losing a live
 * one -- the board dispatch pair (#1993) and the `worktrees:prune` pair (#2002), both hand-installed,
 * both offered for deletion by the remedy, both caught by a PERSON reading the output. A unit the tree
 * has not shipped YET is a normal state, not an error, and no automatic actor can tell it from a
 * retirement.
 *
 * KEYED ON THE DRIFT SET, NOT A COUNT AND NOT A CLOCK -- `fleetBatchOrders`'s rule, for its reason. The
 * key names every drifting unit AND its problem, sorted, so a second unit joining is a new question that
 * reaches the owner, a unit whose problem CHANGES (`NOT INSTALLED` becoming `STALE`) is a new question
 * too, and a host stale in exactly the same way on the next tick mints the identical key and the ledger
 * drops it. A count would collide two different drift sets of the same size, which is #1799's finding.
 *
 * AN ACTION CAUSE, so it is deliberately OUT of `JUDGMENT_CAUSES` and keeps `wake.ts`'s twenty-minute
 * expiry. It names a thing to DO -- read these findings, then run the remedy -- and if the wake does not
 * stick, nothing happens and nobody notices, which is the defect the expiry exists for (#1433, #1435 sat
 * Ready overnight behind a spent causeKey).
 *
 * A SET OF ONLY `manualFix` FINDINGS EMITS NOTHING, AND IS NOT DELIVERED TO ANYONE ELSE INSTEAD (#3703). The order's whole
 * remedy is `host:install`, and a `manualFix` finding is one `host:install` writes no line of (a person's `gh` login, #3643; a
 * dotfile; a Codex trust grant). Offered anyway, it is declined by `orchestrator` on every tick -- correctly -- and the same
 * `unit:problem` key is re-offered (the row measured 6 deliveries), then 30 consecutive ticks of a STUCK line
 * that cannot be escalated, because its subject is `host-units` and not a row. THREE WAYS OUT WERE WEIGHED. A wait on the file
 * it reads needs a new cause and a new ledger rule for one population. Routing it to `ceo` re-offers it to a session that also
 * cannot run anything, under the same expiry. Dropping it from THIS order deletes code and loses nothing the detector holds:
 * `host:check` still reports every `manualFix` finding, which is the detector this row does not touch. WHAT IS LOST, STATED
 * RATHER THAN HIDDEN: a NEW manual-only finding no longer wakes anybody on its own; org-health does not read host drift, so
 * `host:check` is its only reader. A set holding even ONE finding `host:install` can clear is unchanged -- same key, same
 * prompt, the manual findings still listed with their "NOT fixed by the remedy" line -- and once the remedy has run and only the
 * manual ones remain, the order ends by itself.
 *
 * A `UNIT FAILED` FINDING IS LISTED AND IS NO PART OF THE KEY (HEY-35). It comes and goes with each run of the unit, so a key it moved would deliver the other findings again every time it did.
 *
 * `[]` AND `null` BOTH EMIT NOTHING, AND THEY ARE NOT THE SAME CLAIM. `hostUnitDrift` returns `[]` for a
 * clean host AND for a machine with no user systemd manager -- CI, a reviewer's laptop, a container --
 * and `null` here is a read that THREW. All three are silence, because none of them is a stale host; but
 * reading "not asked" as "all correct" is this repository's most-repeated defect, so `driftReport` keeps
 * the two apart in the CLI's output and the tests below assert the three separately rather than once.
 *
 *
 *        @param drift `host:check --json`'s findings; `null` or omitted means not asked or refused and emits nothing, so a caller that cannot read the host never produces a false all-clear or a false alarm
 */
export function hostDriftOrders(drift: { unit: string; problem: string; detail: string; manualFix?: boolean; }[] | null | undefined): {
    session: string; cause: string; subject: string; discriminator: string;
    prompt: string; causeKey: string;
}[] {
  const findings = Array.isArray(drift) ? drift : [];
  if (findings.length === 0) return [];
  if (findings.every((f) => f.manualFix)) return [];
  const key = findings.filter((f) => f.problem !== "UNIT FAILED").map((f) => `${f.unit}:${f.problem}`).sort().join(".");
  return [{
    session: HOST_DRIFT_SESSION,
    cause: "host-units-stale",
    subject: "host-units",
    discriminator: key,
    prompt: `The agent host has drifted from the tree: ${findings.length} finding(s).\n`
      + `${findings.map((f) => `  ${f.unit}: ${f.problem}\n    ${f.detail}`).join("\n")}\n`
      + "THIS IS A DETECTOR, NOT AN INSTALLER. The tick deliberately does not run the remedy: "
      + "`host:install` DELETES every installed `a11ign-*` unit the tree does not ship, and a unit the "
      + "tree has not shipped yet is a normal state no automatic actor can tell from a retirement. "
      + "Twice this org was one command away from deleting a live timer (#1993, #2002) and a person "
      + "reading the output is what stopped it both times.\n"
      + "SO READ BEFORE YOU RUN. Confirm no finding above is a live orphan -- a second reading that does "
      + "NOT go through the same reader, such as a diff of the installed `a11ign-*` set against "
      + "`packages/agent-org/host/` -- and say on the row what it said, whichever way it went. If that "
      + "reading disagrees with this one, STOP and report rather than running the remedy.\n"
      + "Then `pnpm run host:install`, and post whether any `REMOVED` line appeared: not one is expected, "
      + "and a `REMOVED` line is a finding rather than a step. `pnpm run host:check` answers it in the "
      + "same minute -- `hostUnitsInstall` runs `daemon-reload` itself, so nothing waits for the next "
      + "firing.\n"
      + "A STALE UNIT IS NOT A COSMETIC DIFF. The unit files are copies, so a merged edit reaches this "
      + "host only when somebody reinstalls -- and until then every property this repository can read "
      + "about that unit is a property of a file that is not the one running.",
    causeKey: `${HOST_DRIFT_SESSION}/host-units-stale/${key}`,
  }];
}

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
export function rowsWithOpenPr(openPrs: any[] | null | undefined): (row: any) => boolean {
  const open = (openPrs ?? []).filter((pr) => holdersOf(labelsOf(pr)).length === 0);
  return (row) => open.some((pr) => declaredClosedRows(pr?.body, { prRepo: pr?.repo, trackerRepo: row.repoKey ? row.repo : undefined })
    .includes(Number(row.number)));
}

/**
 * `blockerClearedReading`'s orders alone, for every caller that has no use for what was dropped (`decide`: the drops are said by `main`, once).
 * @param args the arguments of `blockerClearedReading`, passed on unchanged
 */
export function blockerClearedOrders(...args: Parameters<typeof blockerClearedReading>) {
  return blockerClearedReading(...args).orders;
}

/**
 * The reads about a scope's ROWS that are made per tick beyond the lists themselves. Run inside `inRepo` for the tracker repository.
 * #1085: `chairmanRows` is the tracker's own verified chairman rows, so a keyed scope offers its chairman's row first as `main` does (the labeller still decides).
 * @param given the open rows and the ready rows the reads are made from
 * @param given.allOpen the open rows of the tracker
 * @param given.rows the ready rows
 */
export function trackerReadings({ allOpen, rows }: { allOpen: any[]; rows: any[]; }) {
  return { claimedComments: claimedRowCommentsWhenHeld(allOpen) ?? [], epics: epicRowsOf(allOpen),
    closedRows: closedAnswerRows(readClosedAnswerRows(defaultRun, endedAnswerSessionTest)), closings: closingsWhenRowsCleared(allOpen),
    chairmanRows: readChairmanPriorityOfOffer(rows, allOpen).chairmanRows };
}

/**
 * The closing times `blockerClearedOrders` and `unclaimedBlockerClearedOrders` back off on, read ONLY when
 * some row -- claimed or not -- has a cleared blocker to ask about (#2286, widened by #2741). `openRows`
 * is already in hand, so the condition costs no call, and a quiet tracker pays nothing
 * (`GH_READS.conditionalOnClearedRows`). `null` when there is nothing to ask about OR the read was
 * refused -- in both cases the caller's fallback is the unstaged first ask.
 * @param openRows the open rows, already in hand
 * @param run how commands run, `defaultRun` by default
 */
function closingsWhenRowsCleared(openRows: any[], run: (args: string[]) => string = defaultRun) {
  return (unclaimedClearings(openRows).length > 0 || anyBlockerClearingCandidate(openRows))
    ? readRecentlyClosed(run) : null;
}

/**
 * PAID ONLY BY A TICK THAT CAN SEE A CLAIM. The `requiredWhenNeeded` shape: the
 * condition is derived from rows already in hand, so an org holding nothing makes no call.
 *
 * Extracted rather than written inline in `main` for the reason the two above it were -- `main`'s job is
 * to deliver what the gate found, and `complexity` counts every inline ternary there.
 *
 *
 * @param openRows the open rows, from which the claim label is read
 * @param run how commands run, `defaultRun` by default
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
  const githubStatus = endGateSpan("startup", startGithubStatus());
  const diskOrders = endGateSpan("diskHeadroom", diskHeadroomTick()); endGateSpan("ghQueue", ghQueueTickOrSay());
  const prs = endGateSpan("readPrs", readPrs());
  const readyRows = endGateSpan("readReadyRows", readReadyRows());

  const cannotAsk = cannotAskExit({ prs, readyRows, identity: () => declaredGhAccount() });
  if (cannotAsk !== null) process.exit(cannotAsk);
  fileOutsideIdleTriage(prs ?? [], { declared: declaredIdentities(), nowMs: Date.now(), run: defaultRun, log: (line) => process.stderr.write(line), enabled: prOwnerRoutingFlagOn() });

  const pacing = endGateSpan("pacing", tickPacing());
  const declaredOthers = scopesOf([homeProjectDeclaration()]).filter((scope) => scope.key !== "");
  const primaryRead = primaryDue(defaultRun, homeScopeOf());
  const { promotableRows, chairmanBlocked, openRowsRead, otherScopes } = readLanesAfterOutageCheck(); endGateSpan("readLanes");
  const eventUnread = eventUnreadForTick(pacing, defaultRun, declaredOthers);
  rememberHomeRead({ primaryRead, promotableRows, chairmanBlocked, openRowsRead, otherScopes });
  const pacedSkips = [{ refused: pacedUnread(pacing, { others: declaredOthers.length > 0 }) }, { refused: primaryUnread(pacing, { primaryRead }) }, { refused: eventUnread }]; const reenqueueState = readReenqueueState(); const waitReads = endGateSpan("waitReads", waitReadsBeforeDecide(prs, otherScopes, openRowsRead, reenqueueState));
  unparkOtherTrackersNow(reenqueueState, otherScopes, waitReads);
  const unreadChairmanRows = endGateSpan("chairmanReads", chairmanReadsRefused(chairmanBlocked ?? []));
  sayUnreadChairmanRows(unreadChairmanRows);
  const { openPrs, rows } = coalescedLanes(prs, readyRows);
  const prFiles = endGateSpan("prFiles", comparablePrFiles([...openPrs, ...pullRequestsOfOthers(otherScopes)]));
  const drain = draining();
  const allOpen = endGateSpan("promoted", promotedWhenUnblocked(openRowsRead ?? []));
  const { claimedComments, closedRows, closings, closedClaims, closedClaimLabels, agents: herdrListing } = readOpenRowFollowUps(allOpen); endGateSpan("followUps");
  const strippedClosedClaims = stripClosedClaims(closedClaimLabels); endGateSpan("stripClosedClaims");
  recordRouteOutcomesOnHost({ listed: closedClaimLabels !== null, gh: defaultRun }); endGateSpan("routeOutcomes");
  const offerHierarchy = endGateSpan("offerHierarchy", offerHierarchyNow(rows, allOpen));
  const rowBranches = endGateSpan("rowBranches", readRowBranches()), branchPrs = endGateSpan("branchPrs", readBranchPrsOfUnclaimed(rows, rowBranches));
  const pools: import("./org-health/claim-and-tick-readings.ts").PoolReading[] = [];
  const offBoard = rowsOffBoardOrSay(undefined, pools), primaryDrift = readPrimaryDriftNow(); endGateSpan("offBoard+primaryDrift");
  const required = endGateSpan("required", requiredWhenNeeded(openPrs));
  const baseTip = endGateSpan("baseTip", baseTipWhenRed(openPrs)), armingSplit = endGateSpan("arming", readArmingOf(openPrs, required));
  const decideArgs = { primaryDrift, primaryPaced: !primaryRead, prs: endGateSpan("withStaleRefusals", withStaleRefusals(endGateSpan("withVerifyStamps", withVerifyStamps(endGateSpan("withEjections", withEjections(endGateSpan("withWaitingEdges", withWaitingEdges(endGateSpan("withPrOwners", withPrOwners(endGateSpan("withEvidenceLabelAges", withEvidenceLabelAges(endGateSpan("withPatchIds", withPatchIds(withCheckMarkers(openPrs, defaultRun, required), defaultRun, required)))), allOpen, stampLookup(), { agents: liveWorkspaceLabels, ended: endedSessionLabels })), allOpen, { dir: REVIEWER_STATE_DIR })), armingSplit?.ejections)), { checkout: verifyCheckoutOf("") })), required)), readyRows: rows, promotableRows: promotableRows ?? [],
    chairmanBlocked: chairmanBlocked ?? [], prFiles, drain, required, baseTip, waitFacts: waitReads?.facts ?? null,
    epics: epicRowsOf(allOpen),
    answerOwed: rowsOwingAnswers({ openRows: allOpen, openPrs, closedRows: closedAnswerRows(closedRows) }),
    openRows: allOpen,
    claimedComments: claimedComments ?? [],
    ...endGateSpan("claimStalls", withClosedClaims(claimStallsWithFacts(openRowsRead, claimedComments, prs, otherScopes, { openRowsPaced: !primaryRead }, waitReads?.facts ?? null), closedClaims)),
    unarmed: armingSplit === null ? null : armingSplit.unarmed, rowBranches, branchPrs, claimRefusals: endGateSpan("claimRefusals", offeredRefusalStreaks(rows, prFiles, { rowBranches, branchPrs, openRows: allOpen, chairmanRows: offerHierarchy.chairmanRows })), offerHierarchy,
    hostDrift: endGateSpan("hostDrift", readHostDrift()),
    closings,
    trunkRed: endGateSpan("trunkRed", readTrunkRed()),
    offBoard: endGateSpan("settleOffBoard", settleOffBoardRows(offBoard, { openRows: allOpen, portFor: boardingPortOf })), callCountSignals: endGateSpan("callCountSignals", rowCallCountSignals(allOpen, liveClaudeTurns(), claimedComments, { waitClearedAt: readWaitClearedAt })), bareAnswerLabels: endGateSpan("bareAnswerLabels", bareAnswerLabelOrders(withAnswerLabel([...allOpen, ...openPrs]), defaultRun, Date.now())), answerGiven: endGateSpan("answerGiven", answerGivenOrders(allOpen)), labJobs: endGateSpan("labJobs", labJobRecordsOrSay()), ...endGateSpan("engineerShare", engineerShareReads(allOpen)) }; const decided = endGateSpan("decide", withStalePrimaryNotice(decideAndTap(decideArgs), primaryDrift));
  const others = endGateSpan("otherScopes", otherScopeTicks({ drain }, otherScopes, openPrs, homeRowsOf(allOpen)));
  endGateSpan("tickFailures", recordTickFailures({ trunkRed: decideArgs.trunkRed, keyedTrunkReds: others.map((tick) => ({ repo: tick.repo, red: tick.trunkRed })), prs: decideArgs.prs }));
  endGateSpan("resolverDefects", fileResolverDefects([...resolverDefectsOf(decideArgs.prs, allOpen), ...others.flatMap((tick) => tick.defects)]));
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
 * @param given the tick's lanes and the seams the canary and the report use
 * @param given.prs the pull requests as read, or `null` when refused
 * @param given.readyRows the ready rows as read, or `null` when refused
 * @param given.identity returns the declared GitHub account, for the report
 * @param given.run how `gh` commands run, `defaultRun` by default
 * @param given.now the clock reading in milliseconds, passed to the canary
 * @param given.dir the state directory of the canary
 * @param given.io the canary's file access, when a test supplies it
 * @param given.write where the report is written, stderr by default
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
 * @param given the lanes the tick read or refused, and the canary's other inputs
 * @param given.prs the pull requests as read, or `null` when refused
 * @param given.readyRows the ready rows as read, or `null` when refused
 * @param given.others the other repositories, each with the lanes it refused
 * @param given.pacedSkips the lanes skipped by pacing
 * @param given.primaryRefused the primary's tracker lanes that were asked and refused
 * @param given.canary the canary's other inputs, passed on unchanged
 */
export function tickLanes({ prs, readyRows, others, pacedSkips, primaryRefused = [], ...canary }: Omit<Parameters<typeof machineryCanaryNow>[0], "unread"> & { prs: any[] | null; readyRows: any[] | null; others: { refused: string[]; }[]; pacedSkips: { refused: string[]; }[]; primaryRefused?: string[]; }): { orders: any[]; unread: string[]; refused: string[]; paced: string[]; } {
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
 * The dead man's switch reads the same listing, and `null` there means not asked, which counts every claim.
 * @param allOpen the open rows
 * @param run how commands run, `defaultRun` by default
 * @param batch the batch runner, `runBatch` for `gh` itself and none for a `run` handed in
 * @param listWorkspaces herdr's listing of live sessions, or none when a `run` is handed in
 * @param ended the labels of the sessions that have ended
 */
export function readOpenRowFollowUps(allOpen: any[], run: (args: string[], repo?: string) => string = defaultRun, batch: typeof runBatch | undefined = run === defaultRun ? runBatch : undefined,
  listWorkspaces: typeof readAgents | undefined = run === defaultRun ? readAgents : undefined, ended: () => Map<string, number> = endedSessionLabels) {
  const agents = listWorkspaces === undefined ? [] : listWorkspaces();
  return readWithFirstWaveTogether((read) => ({
    claimedComments: claimedRowCommentsWhenHeld(allOpen, read),
    closedRows: readClosedAnswerRows(read, listWorkspaces === undefined ? null : () => endedAnswerSessionTest(agents, ended)),
    closings: closingsWhenRowsCleared(allOpen, read),
    closedClaims: closedClaimsWhenWorkerListed(agents, read),
    closedClaimLabels: closedClaimLabelsWhenListed(listWorkspaces === undefined ? null : agents, read),
    agents: listWorkspaces === undefined ? null : agents,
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
 * @param run how commands run, `defaultRun` by default
 * @param batch the batch runner, `runBatch` for `gh` itself and none for a `run` handed in
 */
export function readLanesAfterOutageCheck(run: (args: string[], repo?: string) => string = defaultRun, batch: typeof runBatch | undefined = run === defaultRun ? runBatch : undefined) {
  return readWithFirstWaveTogether((read) => ({ ...primaryLanes(read, homeScopeOf(), () => readTrackerLanes(read), { promotableRows: null, chairmanBlocked: null, openRowsRead: null }), otherScopes: readOtherScopes(read) }), run, batch);
}

/**
 * Every NON-PRIMARY scope the declaration lists, with its lanes read ONCE. Empty for one project, which is what keeps one project's orders
 * identical to what they were. #3095: read BEFORE the primary's own B4 comparison, because that comparison needs these pull requests too,
 * and handed on to `otherScopeTicks` so it is not a second read.
 * (#3566) THEIR FIRST READS GO OUT TOGETHER (`readWithFirstWaveTogether`), one wait for the repositories instead of one per repository.
 * @param run how commands run, `defaultRun` by default
 *  @param batch the batch runner: `runBatch` for `gh` itself, none for a `run` handed in
 */
export function readOtherScopes(run: (args: string[], repo?: string) => string = defaultRun, batch: typeof runBatch | undefined = run === defaultRun ? runBatch : undefined): { scope: Scope; read: ReturnType<typeof readLanes>; }[] {
  const scopes = scopesOf([homeProjectDeclaration()]).filter((scope) => scope.key !== "");
  const wanted = otherScopesForTick(run, scopes, tickPacing());
  return readWithFirstWaveTogether((aimed) => wanted.map((scope) => ({ scope, read: readLanes(scope, aimed) })), run, batch);
}

/**
 * #2849: `decide`, with the call RECORDED for the shadow-window runner (#2846): the arguments it was given and its RAW return, before
 * `withStalePrimaryNotice`. A helper rather than three lines in `main`, which is at its physical-line limit. DORMANT unless
 * `<stateDir>/shadow-window-open` exists, and a failed write is a stderr line, never a different tick (`shadow-reads.ts`).
 * @param args the arguments `decide` is given, recorded for the shadow runner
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
 * @param prs the pull requests as read, or `null` when refused
 * @param otherScopes the other repositories' lists, each with its lanes read once
 * @param openRowsRead the open rows as read, or `null` when refused
 * @param state the reenqueue state, from which the other trackers' rows are read
 */
function waitReadsBeforeDecide(prs: any[] | null, otherScopes: Parameters<typeof pullRequestsOfOthers>[0], openRowsRead: any[] | null, state: CanaryState) {
  return waitTickFacts({ prsRead: prs === null ? null : [...prs, ...pullRequestsOfOthers(otherScopes)], openRowsRead: withTrackerRows(openRowsRead, otherScopes, state), now: Date.now() });
}

/**
 * #3883: THE ACT, and the only place the gate takes a label off a CLOSED row. The close path strips only a close it drives itself (`close-rows-for-merged-pr.ts`, and its sweep over
 * MERGED pull requests), so a row closed by hand, as not planned, or by a `Closes` GitHub resolved with another actor kept `in-progress` for ever and the pile refilled (#3866 stripped
 * 244 of 270 once). The decision a hand close cannot make -- is the holder listed -- is made here, where herdr's listing is already in hand, and the strip is the close path's own
 * (`stripClaimLabelsVia`), so the two cannot disagree on which labels go.
 *
 * SAID ON STDERR, NEVER STDOUT: stdout is the orders, one JSON line each. A row KEPT because its holder is listed is NAMED (it stays until that seat releases it), and an unread
 * read or an unasked one is said as such and never as "no debris". A refused edit is said and the tick goes on: the next tick asks again.
 *
 *
 * @param asked the closed rows read with herdr's listing, or `null` when the listing was missing
 * @param given the injected `gh`, output, repository and clock
 * @param given.gh runs the label edit
 * @param given.say writes each line, to stderr by default
 * @param given.repo the repository the rows are in
 * @param given.nowMs the clock reading in milliseconds
 * @returns how many rows had their labels taken off
 */
export function stripClosedClaims(asked: ReturnType<typeof closedClaimLabelsWhenListed>, { gh = defaultRun, say = (line) => process.stderr.write(`${line}\n`), repo = repoNow(), nowMs = Date.now() }: { gh?: (args: string[]) => unknown; say?: (line: string) => void; repo?: string; nowMs?: number; } = {}): number {
  if (asked === null) { say("GATE: closed rows' claim labels were NOT read this tick: herdr's listing was missing or incomplete, so no holder can be called unlisted."); return 0; }
  for (const unread of asked.unread) say(`GATE: the closed rows of ${unread} still carrying a claim label were NOT read this tick (the read was refused) -- none of its was stripped.`);
  if (asked.rows === null) return 0;
  const { strip, kept } = closedClaimDebris(asked.rows, asked.agents, nowMs);
  for (const { number, holders, repo: at } of kept) say(`GATE: closed ${at === undefined ? "" : `${at}`}#${number} keeps its claim labels: ${holders.join(", ")} is listed by herdr, and releases it.`);
  const results = strip.map(({ number, labels, repo: at }) => stripClaimLabelsVia(number, labels, at ?? repo, { gh, say, logPrefix: "GATE" }));
  return results.filter((result) => result === "stripped").length;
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
 * @param given the tick's reads and decisions, as `readGateTick` returns them
 * @param given.armingSplit the unarmed pull requests and the ejections from the arming read, or `null` when refused
 * @param given.branchPrs the open pull requests of each unclaimed row's branch
 * @param given.decideArgs the arguments `decide` was given
 * @param given.decided the orders `decide` returned
 * @param given.diskOrders the disk-headroom orders, emitted first
 * @param given.drain whether the org is draining
 * @param given.herdrListing herdr's listing of live sessions, or `null` when not read
 * @param given.incident the GitHub incident hold: its orders, signals and held set
 * @param given.offerHierarchy who the chairman's rows are, and the milestone ranking
 * @param given.orders the orders the tick has so far, to which the checks append
 * @param given.pacedSkips the lanes skipped by pacing, each with its refused names
 * @param given.pacing the pool pacing reading of this tick
 * @param given.pools the GraphQL budget readings the off-board read named
 * @param given.prFiles the comparable file lists of the open pull requests
 * @param given.prs the pull-request lane of the home repository, or `null` when refused
 * @param given.primaryRead whether the primary's tracker lanes were read this tick
 * @param given.promotableRows the promotable rows read, or `null` when refused
 * @param given.readyRows the ready-rows lane, or `null` when refused
 * @param given.reenqueueState the reenqueue state the flags and memos are kept in
 * @param given.required the merge-queue read, or `null` when not needed
 * @param given.rowBranches the branches of the unclaimed rows
 * @param given.rows the ready rows, an empty list when refused
 * @param given.strippedClosedClaims how many closed rows had their claim labels taken off
 * @param given.waitReads the wait reads made ahead of the decision, or `null` when refused
 * @param given.chairmanBlocked the chairman-blocked rows read, or `null` when refused
 * @param given.claimedComments the comments of the claimed rows, or `null` when refused or not asked
 * @param given.allOpen the open rows, promoted where unblocked
 * @param given.openPrs the open pull requests, an empty list when refused
 * @param given.openRowsRead the open rows as read, or `null` when refused
 * @param given.otherScopes the other repositories' lists, each with its lanes read once
 * @param given.others the other repositories' ticks: their orders, blocked rows and defects
 * @param given.performedOnPrs how many actions were performed on pull requests
 */
function emitTick({ armingSplit, branchPrs, decideArgs, decided, diskOrders, drain, herdrListing, incident, offerHierarchy, orders, pacedSkips, pacing, pools, prFiles,
  prs, primaryRead, promotableRows, readyRows, reenqueueState, required, rowBranches, rows, strippedClosedClaims, waitReads, chairmanBlocked,
  claimedComments, allOpen, openPrs, openRowsRead, otherScopes, others, performedOnPrs }: ReturnType<typeof readGateTick>) {
  const performed = performedOnPrs + strippedClosedClaims;
  orders.push(...incident.signal);
  const shelvedHere = partitionUnclaimed(rows, prFiles, { rowBranches, branchPrs, openRows: allOpen, chairmanRows: offerHierarchy.chairmanRows, waitFacts: waitFactsOf(waitReads) }).blocked;
  const keyedTrackers = otherScopes.flatMap(({ scope, read }) => (scope.tracker === null ? [] : [[scope.tracker.repo, read.openRows ?? []] as const]));
  const shelvedElsewhere = others.flatMap((tick, at) => tick.blocked.map((row) => ({ ...row, repo: otherScopes[at].scope.tracker?.repo })));
  orders.push(...endGateSpan("blockingImpact", blockingImpactOrders({ shelved: [...shelvedHere, ...shelvedElsewhere], openRows: allOpen, trackers: Object.fromEntries(keyedTrackers), prs: [...openPrs, ...pullRequestsOfOthers(otherScopes)], stateDir: REVIEWER_STATE_DIR })));
  orders.push(...endGateSpan("chainWait", chainWaitOrders({ prs: [...openPrs, ...pullRequestsOfOthers(otherScopes)], rows: allOpen, stateDir: REVIEWER_STATE_DIR, state: readReenqueueState(), now: Date.now(), log: (line) => process.stderr.write(line) })));
  orders.push(...endGateSpan("closedUnderHalf", closedUnderHalfOrders({ prs: [...openPrs, ...pullRequestsOfOthers(otherScopes)], homeRepo: repoNow(), stateDir: REVIEWER_STATE_DIR, state: readReenqueueState(), log: (line) => process.stderr.write(line),
    trackers: [{ repo: repoNow(), rows: openRowsRead }, ...otherScopes.flatMap(({ scope, read }) => (scope.tracker === null ? [] : [{ repo: scope.tracker.repo, rows: read.openRows }]))] })));
  orders.push(...endGateSpan("queueEntryNoRun", queueEntryNoRunOrders({ prs: [...openPrs, ...pullRequestsOfOthers(otherScopes)], scope: repoNow(), run: defaultRun, state: readReenqueueState(), stateDir: REVIEWER_STATE_DIR, now: Date.now(), log: (line) => process.stderr.write(line) })));
  const sessionPrOutsideOn = outsideSessionPrFlagOn({ asked: undefined }, () => reenqueueState);
  const sessionPrNamed = sessionPrOutsideNow({ on: sessionPrOutsideOn, prs, declared: declaredIdentities() });
  const releaseSeen: { runs?: ReleaseRuns | null } = {};
  const boardSeen: { offers?: number | null } = {};
  orders.push(...endGateSpan("reviewerAuth", reviewerAuthTick({ orders })), ...endGateSpan("repeatingLines", repeatingLinesTick({ settle: (groups) => settleCitedRepeatingLines(groups, { openRows: [...(openRowsRead ?? []), ...otherScopes.flatMap(({ read }) => read.openRows ?? [])], portFor: portOf }) })), ...endGateSpan("orgHealth", orgHealthSkipped(pacing, { primaryRead }) ? [] : orgHealthTogether({ prsRead: prs, keyedPrsRead: pullRequestsOfOthers(otherScopes), readyRead: readyRows, openRowsRead, claimedComments: claimedCommentsForClock(allOpen, claimedComments), decideArgs, decided, held: incident.held, pools }, { readToolAgreement, readNodeStrips,
    raiseReleaseIncidents: (reads) => { fileReleaseIncidents(reads, { run: defaultRun, tracker: repoNow() }); },
    readClassRepeat: () => readClassRepeat(defaultRun, repoNow(), liveClassRepeatIo()), readReleaseBehind: releaseBehindNow, readFlagSwitches: readFlagSwitchesFor(openRowsRead), readTickRecord: () => readTickRecordState(stateEntryPath(TICK_RECORD_FILE)), readTickHealth: tickHealthNow, readSweeps: readSweepFact, readWaits: unparkingWaits(() => waitReads, { run: defaultRun }), readSessionPrOutside: () => ({ enabled: sessionPrOutsideOn, prs: sessionPrNamed === null ? null : sessionPrNamed.map((pr) => ({ ...pr, since: reenqueueState.memo[`outside:${pr.number}`] ?? Date.now() })) }) },
    { repo: repoNow(), openRowsRead, claimedComments: claimedCommentsForClock(allOpen, claimedComments), now: Date.now(), onReleaseRuns: (runs) => { releaseSeen.runs = runs; }, onBoardTruthOffers: (count) => { boardSeen.offers = count; } })),
    ...endGateSpan("rulingOrders", rulingOrdersNow({ prsRead: prs, openRowsRead, now: Date.now() })),
    ...holdHolderOrdersNow({ prs: prs === null ? null : [...prs, ...pullRequestsOfOthers(otherScopes)] }));
  endGateSpan("holdHolders");
  const verdictDeliveryOn = machineryFlagOn(reenqueueState, VERDICT_DELIVERY_FLAG);
  const lanes = tickLanes({ prs, readyRows, others, pacedSkips, primaryRefused: primaryRefusedLanes({ promotableRows, chairmanBlocked, openRowsRead }, { primaryRead }), unarmed: armingSplit === null ? null : armingSplit.unarmed, releaseRuns: releaseSeen.runs ?? null, boardTruthOffers: boardSeen.offers ?? null, suppressions: incident.suppressions, stranded: armingSplit?.stranded ?? [], ownerless: ownerlessUnreached(prs, required), authorFallbacks: authorFallbackTimes(), sessionPrOutside: sessionPrNamed === null ? null : sessionPrNamed.map((pr) => pr.number), conflictingIdle: conflictingIdleNow({ on: verdictDeliveryOn, prs, agents: herdrListing, ownerOf: ownerOfPr }), verdictUndelivered: verdictUndeliveredNow({ on: verdictDeliveryOn, dir: REVIEWER_STATE_DIR, pull: pullReadOf(defaultRun, repoNow()) }), ejectedNetwork: armingSplit === null ? null : armingSplit.networkNotRequeued.flatMap((ejection) => (ejection.at === null ? [] : [ejection.at])) });
  orders.push(...lanes.orders); endGateSpan("machineryCanary");
  endGateSpan("approvedUnqueued", approvedUnqueuedNow({ prs: prsPlusOthers(prs, otherScopes), repos: homeProjectDeclaration().tracker.map((t) => t.repo), repo: repoNow(), stateDir: REVIEWER_STATE_DIR, run: defaultRun }));
  orders.unshift(...diskOrders);
  orders.push(...endGateSpan("repeatedOrders", repeatedOrdersTick()));
  orders.push(...deadMansSwitch({ orders, drain, performed, openRows: openRowsRead, agents: herdrListing }), ...retrospectiveTick()); endGateSpan("deadMansSwitch+retrospective");
  const emitted = quietOrgHealth(settleOverdueLists(orders, { portFor: portOf }), { dir: REVIEWER_STATE_DIR }); endGateSpan("settleOrders");
  for (const order of emitted) process.stdout.write(`${JSON.stringify(order)}\n`);

  endGateSpan("reportWithheld", reportWithheld({ drain, blocked: [...shelvedHere, ...partitionFleetBatch(allOpen).waiting, ...others.flatMap((tick) => tick.blocked)] }));

  const { unread, refused, paced } = lanes;
  if (unread.length > 0) exitPartial({ refused, paced }, emitted.length);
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
