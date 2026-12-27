/**
 * The outcome clock's facts: the claimed rows and open pull requests that have not moved, each named by the shape it is in and by whom it is held.
 */
import { labelsOf } from "../vocabulary.ts";
import { CLAIM_LABEL } from "../../claims/claim-labels.ts";
import type { ClaimMoves, HoldersForClockInput, Holders, UntouchedMoves } from "./outcome-clock-facts.types.ts";

/**
 * #3486 (slice 2b): HOW LONG A HOLDER MAY SIT IDLE ON A CLAIM THAT HAS MOVED NOTHING before the row is NAMED for it (`never-started`, `wait-premise-gone`).
 * MEASURED 2026-10-04 (a reading at a moment: re-derive before quoting), and read as the LAST commit a holder that is going to move still makes, not as a
 * multiple of a median: the median is 4 minutes, so "3 x median" would be 12 minutes, and a bound that short names a holder between two turns.
 *   POPULATION  33 rows closed by a merged pull request, the newest 45 merged of the project's own repository (`gh pr list --state merged --limit 45
 *               --json number,createdAt,mergedAt,commits,closingIssuesReferences`, a larger page is refused by GitHub's node limit), each with the
 *               newest `claimed by` record before its first commit (`gh issue list --state closed --limit 300 --json number,closedAt,comments`).
 *   THE GAP     claim record to the pull request's FIRST COMMIT: p50 / p75 / p90 / p95 / max = 4.0 / 8.3 / 50.4 / 77.0 / 101.4 min; claim to the pull
 *               request OPENING, for comparison: 26.7 / 43.8 / 62.9 / 103.4 / 133.6 (`IDLE_CLAIMANT_MINUTES`'s own 27-42 reading agrees).
 *   RESULT      77.0 is the p95, plus one tick (about 2 minutes) of margin, rounded to 80.
 * WHAT THIS DOES NOT PROVE: that 33 rows are the distribution (the thinnest of this file's three readings), nor that a holder was `idle` throughout
 * (`herdr` keeps no history). **IT IS BELOW `OVERDUE_ROW_MINUTES` (135) AND THE CLOCK DOES NOT YET READ IT AS A BOUND**: `boundOf` is in `org-health.ts`,
 * a file #3533 declares, so today it only decides whether a row the 135-minute clock raises is NAMED for the shape. #3495's 100 minutes is therefore
 * NOT raised by it (`outcome-clock.test.ts` says so), and the follow-up is `boundOf` reading a per-item bound.
 */
export const OVERDUE_IDLE_CLAIM_MINUTES = 80;

/**
 * The reasons an idle claimed row is NAMED for, besides `claimed` and `held`. A LABEL on the alarm and never a condition for raising it. `NO_WAIT` (#3569) is
 * the general one: the holder is idle, nothing has moved for the bound, and it declares NO wait the gate can read (a row field, or a kind on a pull request
 * it owns), whether or not it once moved -- the two named shapes are the cases where the CAUSE is known.
 */
export const IDLE_CLAIM_REASON = Object.freeze({ NEVER_STARTED: "never-started", WAIT_PREMISE_GONE: "wait-premise-gone", NO_WAIT: "idle-no-wait" });

/**
 * #3486: WHOM THE CLAIMED ROWS ARE HELD BY, for `overdueFacts`: the claim-stall tick's moves (`decideArgs.claimFacts`; `undefined` is a caller that did not
 * ask, so the rows are named `claimed`/`held` only) and, only when some row is in question for the idle shapes, herdr's listing.
 * @param input the open rows and the claim facts
 * @param input.openRowsRead the open rows, `null` when refused
 * @param input.claimFacts the claim-stall tick's facts, `undefined` when the caller does not ask
 * @param input.now the tick's clock, in epoch milliseconds
 * @param input.readHolderAgents reads the herdr listing
 */
export function holdersForClock({ openRowsRead, claimFacts, now, readHolderAgents }: HoldersForClockInput): Holders | undefined {
  if (claimFacts === undefined) return undefined;
  const { moves } = claimFacts;
  return { moves, now, agents: openRowsRead !== null && needsHolderAgents(openRowsRead, moves, now) ? readHolderAgents() : null };
}

/**
 * Whether the herdr listing is NEEDED: some claimed row is in question for the idle shapes. A quiet org, and a tick whose claims are all moving or own a
 * pull request, makes no herdr call (`work-gate.ts` pays for a read only when a condition derived from rows in hand asks for it).
 * @param openRows the open rows, whose claimed rows may need the herdr listing
 * @param moves the claim-stall tick's moves, `null` when it evaluated none
 * @param now the tick's clock, in epoch milliseconds
 */
export function needsHolderAgents(openRows: any[], moves: Map<number, ClaimMoves> | null, now: number) {
  return openRows.some((row) => labelsOf(row).includes(CLAIM_LABEL) && untouchedMoves(row.number, { moves, agents: null, now }) !== null);
}

/**
 * The moves of a claimed row that is IN QUESTION for the idle shapes: read, not merged and untouched for `OVERDUE_IDLE_CLAIM_MINUTES`. A row owning a pull
 * request IS in question since #3569 (it used to be `pr-owned` and so never read): the holder's wait on that pull request is a fact `idleClaimantReading`
 * can read, and a holder idle on one with none is the stall. `null` for any row outside that, so neither the herdr listing nor a reading is spent on it.
 * @param number the row's number
 * @param holders the claim moves, the clock and the herdr listing the tick holds
 */
function untouchedMoves(number: number, holders: Holders): UntouchedMoves | null {
  const moves = holders.moves?.get(number);
  if (moves === undefined || moves.mergedAt !== null) return null;
  const lastMove = Math.max(...[moves.claimedAt, moves.comment, moves.commit, moves.push].filter((at) => at !== null));
  return holders.now - lastMove >= IDLE_CLAIM_MS ? { moves, lastMove } : null;
}

const IDLE_CLAIM_MS = OVERDUE_IDLE_CLAIM_MINUTES * 60_000;
