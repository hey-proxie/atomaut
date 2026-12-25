import { spawnSync } from "node:child_process";
import { CLAIM_LABEL } from "../../claims/claim-labels.ts";
import { todayIso } from "../../holds/waiting-condition.ts";
import { ownerlessRedPrs } from "../pr-orders.ts";
import { readLabJobRecords, readDispatchedLabJobs } from "../lab-job-orders.ts";
import { hasReadyWhenUnblockedDeclaration, githubReadyIo, promoteReadyWhenUnblocked, reportReadyWhenUnblocked } from "../ready-when-unblocked.ts";
import { EXIT, defaultRun } from "../reads/read-memo-and-exit.ts";
import { type Budget, budgetLine } from "../../gh/gh-conditional.ts";
import { holderWaitingOn, unclaimedClearings } from "../causes/rows-blocker-cleared.ts";
import { readRowsOffBoard } from "../causes/rows-off-board.ts";
import { NOT_STARTABLE, declaredBlockers, labelsOf, sessionOf } from "../vocabulary.ts";
import { commandProgram } from "../../command-program.ts";
export { withStaleRefusals, staleRefusalOf, REVIEW_BLOCKED_SWITCH_ENV } from "./tick-decisions-and-flags/stale-refusal-record.ts";
export type { StaleRefusalPort } from "./tick-decisions-and-flags/stale-refusal-record.ts";
import { ownerlessAskFlagOn, prOwnerRoutingFlagOn } from "./tick-decisions-and-flags/machinery-flag-readings.ts";
export { homeRowsOf, recordTickFailures, readScopeTrunkRed, otherScopeTicks, readLanes, pullRequestsOfOthers, withEjections, scopeTick } from "./tick-decisions-and-flags/scope-tick-readings.ts";
export type { HomeRows } from "./tick-decisions-and-flags/scope-tick-readings.ts";
export { decide } from "./tick-decisions-and-flags/decide-orders.ts";
export { blockerClearedReading } from "./tick-decisions-and-flags/blocker-cleared-reading.ts";
export { ACCEPTANCE_GATE_SWITCH_ENV, TREE_WIDE_GUARDS_SWITCH_ENV, MAX_ACCEPTANCE_RUNS_PER_TICK, acceptanceJobOf, gateUnarmedOnAcceptance } from "./tick-decisions-and-flags/acceptance-gate-arming.ts";
export { GREEN_UNARMED_SWITCH_ENV, readArmingOf, settleUnarmedPrs } from "./tick-decisions-and-flags/unarmed-pr-arming.ts";
export { ownerlessAskFlagOn, prOwnerRoutingFlagOn, recheckFlagOn, outsideSessionPrFlagOn, rowReviewSkillFlagOn, sameHeadRefailFlagOn } from "./tick-decisions-and-flags/machinery-flag-readings.ts";

/**
 * agent-org#1648: the numbers of the red, chairman-opened pull requests NO ORDER REACHES. With `prs.ownerlessAsk` and `prs.ownerRouting` both on, every one is asked of `OWNERLESS_ASK_SESSION`, so none is unreached. `null` when the pull requests are unread.
 * @param prs the open pull requests, or null when they are unread
 * @param required the checks that can block a merge, or null when they are unread
 */
export function ownerlessUnreached(prs: any[] | null, required: string[] | null): number[] | null {
  if (prs === null) return null;
  if (ownerlessAskFlagOn() && prOwnerRoutingFlagOn()) return [];
  return ownerlessRedPrs(prs, { required }).map((pr) => pr.number);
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
export function readHostDrift(): { unit: string; problem: string; detail: string; }[] | null {
  const run = spawnSync(process.execPath, [commandProgram("host:check"), "--json"], { encoding: "utf8" });
  if (run.status !== 0 || typeof run.stdout !== "string") return null;
  return findingsOf(run.stdout);
}

function findingsOf(stdout: string): { unit: string; problem: string; detail: string; }[] | null {
  try {
    const parsed = JSON.parse(stdout);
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
export function rowsOffBoardOrSay(log: (line: string) => void = (line) => process.stderr.write(line), pools: import("../../org-health/claim-and-tick-readings.types.ts").PoolReading[] = [],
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
  const clearings = unclaimedClearings(rows, todayIso(), now).filter(({ row }) => hasReadyWhenUnblockedDeclaration(row.body));
  if (clearings.length > 0) reportReadyWhenUnblocked(promoteReadyWhenUnblocked({ clearings, notStartable: NOT_STARTABLE, now }, githubReadyIo(defaultRun)), (line) => process.stderr.write(line));
  return rows;
}

