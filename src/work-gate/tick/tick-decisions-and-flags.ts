import { CLAIM_LABEL } from "../../claim-labels.ts";
import { todayIso } from "../../waiting-condition.ts";
import { homeProjectDeclaration } from "../../project-config.ts";
import { ownerlessRedPrs } from "../pr-orders.ts";
import { readDispatchedLabJobs } from "../lab-job-orders.ts";
import { declaresReadyWhenUnblocked, githubReadyIo, promoteReadyWhenUnblocked, reportReadyWhenUnblocked } from "../ready-when-unblocked.ts";
import { defaultRun } from "../reads/read-memo-and-exit.ts";
import { type Budget } from "../../gh-conditional.ts";
import { endedSessionLabels, liveWorkspaceLabels } from "../causes/rows-answers.ts";
import { holderWaitingOn, unclaimedClearings } from "../causes/rows-blocker-cleared.ts";
import { NOT_STARTABLE, declaredBlockers, labelsOf, sessionOf } from "../vocabulary.ts";
import { ownerlessAskFlagOn, prOwnerRoutingFlagOn } from "./tick-decisions-and-flags-m2.ts";
import type { HomeRows } from "./tick-decisions-and-flags-m3.ts";
export { ACCEPTANCE_GATE_SWITCH_ENV, GREEN_UNARMED_SWITCH_ENV, MAX_ACCEPTANCE_RUNS_PER_TICK, REVIEW_BLOCKED_SWITCH_ENV, TREE_WIDE_GUARDS_SWITCH_ENV, acceptanceJobOf, gateUnarmedOnAcceptance, otherScopeTicks, pullRequestsOfOthers, readArmingOf, readScopeTrunkRed, recordTickFailures, scopeTick, settleUnarmedPrs, withEjections, withStaleRefusals } from "./tick-decisions-and-flags-m3.ts";
export type { HomeRows, StaleRefusalPort } from "./tick-decisions-and-flags-m3.ts";
export { decide, labJobRecordsOrSay, outsideSessionPrFlagOn, ownerlessAskFlagOn, prOwnerRoutingFlagOn, rowReviewSkillFlagOn, sameHeadRefailFlagOn } from "./tick-decisions-and-flags-m2.ts";
export { blockerClearedReading, exitPartial, readHostDrift, readLanes, recheckFlagOn, rowsOffBoardOrSay, staleRefusalOf, tickReadingLines } from "./tick-decisions-and-flags-m1.ts";

/**
 * agent-org#1648: the numbers of the red, chairman-opened pull requests NO ORDER REACHES. With `prs.ownerlessAsk` and `prs.ownerRouting` both on, every one is asked of `OWNERLESS_ASK_SESSION`, so none is unreached. `null` when the pull requests are unread.
 */
export function ownerlessUnreached(prs: any[] | null, required: string[] | null): number[] | null {
  if (prs === null) return null;
  if (ownerlessAskFlagOn() && prOwnerRoutingFlagOn()) return [];
  return ownerlessRedPrs(prs, required).map((pr) => pr.number);
}

/**
 * The lab jobs dispatched and not yet ended (#3007), or `null` when the read was refused -- SAID on stderr, and `null`, never `[]`: an
 * empty list reads as "nothing waits". A local `ps`: it adds nothing to `GH_READS`.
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
 * A CLAIMED row `blockerClearedOrders` would ask about -- the same conditions that function screens
 * with EXCEPT `resumed`, which needs `openPrs` that this gate site does not carry (`main`/`trackerReadings`
 * read `closings` before `code.prs` exists in a split-repo scope, #2618). Ignoring it makes this a
 * SUPERSET of `blockerClearedOrders`' own population, never a narrower one: an already-resumed row pays
 * for a `closings` read it turns out not to need, exactly as `unstaged first ask` already tolerates for a
 * refused one.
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

/** The primary tracker's open rows, handed to the scopes that have none of their own; `undefined` when the declaration names no primary tracker. */
export function homeRowsOf(rows: any[]): HomeRows | undefined {
  const repo = homeProjectDeclaration().tracker.find((entry) => entry.key === "")?.repo;
  return repo === undefined ? undefined : { rows, repo, io: { agents: liveWorkspaceLabels, ended: endedSessionLabels } };
}

/**
 * Every lane this tick could not read, named -- the primary's own two and each other scope's. A refusal in one repository is
 * REPORTED beside the orders the others produced and never drops them (#2618).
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
 */
export function markOutageReads(orders: any[], { outage }: { outage: boolean; }): any[] {
  return outage ? orders.map((order) => ({ ...order, outageNow: true })) : orders;
}

/**
 * THIS TICK'S OWN SHARED-OUTAGE READING (#2685): every read whose refusal is distinguishable from "found
 * nothing", from the primary scope and every other declared one (`others`' own `refused` already counts
 * each of ITS unread lanes by name, the same way `unreadLanes` reports them).
 */
export function outageThisTick({ prs, readyRows, promotableRows, chairmanBlocked, openRows, claimedComments, offBoard, others, primaryRead = true }: {
        prs: any[] | null; readyRows: any[] | null; promotableRows: any[] | null; chairmanBlocked: any[] | null;
        openRows: any[] | null; claimedComments: any[] | null; offBoard: any[] | null; others: { refused: string[]; }[]; primaryRead?: boolean;
    }): boolean {
  // agent-org#1401: a primary the pacing SKIPPED has `null` tracker lanes BY DESIGN (`primaryLanes`), which is not a refusal and is not counted as one
  const primaryLanes = primaryRead ? [promotableRows, chairmanBlocked, openRows] : [];
  return sharedReadOutage(refusedReadCount([prs, readyRows, ...primaryLanes, claimedComments, offBoard])
    + others.reduce((n, tick) => n + tick.refused.length, 0));
}

/**
 * Did GitHub itself refuse THIS TICK's reads -- as opposed to one lane's own trouble? Neither `outageOf`
 * (a causeKey's own addressed SESSION being unavailable, #2256) nor #2031's pool-exhaustion guard asks
 * this: both ask about a SESSION or a POOL, never about the reads a tick itself just made.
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
 */
export function refusedReadCount(reads: (any[] | null)[]): number {
  return reads.filter((read) => read === null).length;
}

/**
 * #4064: PROMOTE THE CLEARED ROWS THEIR FILERS DECLARED `Ready-when-unblocked: yes`, in place, and hand the same list back. `unclaimedClearings` is the population the `unclaimed-blocker-cleared`
 * order asks about, so the two cannot disagree on "cleared"; a promoted row leaves it because its tick object now carries `ready`. Writes nothing for a row without the line.
 */
export function promotedWhenUnblocked(rows: any[]): any[] {
  const now = Date.now();
  const clearings = unclaimedClearings(rows, todayIso(), now).filter(({ row }) => declaresReadyWhenUnblocked(row.body));
  if (clearings.length > 0) reportReadyWhenUnblocked(promoteReadyWhenUnblocked({ clearings, notStartable: NOT_STARTABLE, now }, githubReadyIo(defaultRun)), (line) => process.stderr.write(line));
  return rows;
}

