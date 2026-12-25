/**
 * The outcome clock's facts: the claimed rows and open pull requests that have not moved, each named by the shape it is in and by whom it is held.
 */
import { labelsOf, sessionOf } from "../vocabulary.ts";
import { openBlockers } from "../causes/rows-amended.ts";
import { CLAIM_LABEL } from "../../claims/claim-labels.ts";
import { claimRecordOf } from "../../claims/claim-record.ts";
import { idleClaimantReading } from "../../claims/idle-claimant.ts";
import { familyNumber } from "../../pulls/arm-pr.ts";
import { readAgents } from "../../agents/herdr-agents.ts";
import { waitingOn, fleetWaitingOn, notBeforeDate, todayIso } from "../../holds/waiting-condition.ts";
import { NEEDS_CHAIRMAN_LABEL } from "../../project/project-vocabulary.ts";
import { stallReasonOf, ownerOfPr } from "../pr-orders/pr-gate-readings.ts";
import { epochOrNull } from "./tick-read-scope.ts";

/**
 * `moves` is the claim-stall tick's reading of every claimed row (`ClaimFactsOfTick.moves`; `null` when that tick evaluated none), `agents` herdr's own
 * workspace listing (`null` when herdr could not be asked).
 */
export type Holders = { moves: Map<number, ClaimMoves> | null, agents: {label: string, status: string}[] | null, now: number };

export type ClaimMoves = import("../claim-stall-tick.ts").ClaimMoves;

export function claimedRowFacts(openRows: any[], claimedComments: any[], holders?: Holders): import("../../org-health/overdue-readings.types.ts").OverdueCandidate[] {
  return claimedRowReadings(openRows, claimedComments, holders).items;
}

/**
 * #3486: THE OUTCOME CLOCK'S FACTS: the PRs and, when the tick holds the claimed rows' comments, the rows. `claimedComments` is `undefined` for a caller
 * that does not ask (silent: the rows are not clocked), and `null` for a refused read (a stated unknown). An open list that was refused clocks
 * nothing and says so; a refused PR list is `items: null`. `holders` (slice 2b) is whom the rows are held by: omitted, the rows are named `claimed`/`held`
 * only; `moves: null` is a claim-stall tick that read no claim, and a listing herdr could not give is `unread` -- said when some row needed it.
 * @param input the rows, pull requests and claim facts the tick holds
 * @param input.prsRead the open pull requests, `null` when refused
 * @param input.openRowsRead the open rows, `null` when refused
 * @param input.claimedComments the claimed rows' comments, `undefined` when the caller does not ask
 * @param input.required the checks the gate requires
 * @param input.now the tick's clock, in epoch milliseconds
 * @param input.holders whom the claimed rows are held by, when the caller asks
 */
export function overdueFacts({ prsRead, openRowsRead, claimedComments, required, now, holders }: { prsRead: any[] | null; openRowsRead: any[] | null; claimedComments?: any[] | null; required: string[] | null; now: number; holders?: Holders; }): { items: import("../../org-health/overdue-readings.types.ts").OverdueCandidate[] | null; unread: string[]; } {
  if (prsRead === null) return { items: null, unread: [] };
  const prs = stalledPrFacts(prsRead, required, { now });
  if (claimedComments === undefined) return { items: prs, unread: [] };
  if (openRowsRead === null) return { items: prs, unread: ["the open rows"] };
  if (claimedComments === null) return { items: prs, unread: ["the claimed rows' comments"] };
  const rows = claimedRowReadings(openRowsRead, claimedComments, holders);
  const unread = holders !== undefined && holders.moves === null && rows.items.length > 0 ? ["the claim-stall tick's reading of the claimed rows"] : [];
  return { items: [...prs, ...rows.items], unread: rows.unknown.length > 0 ? [...unread, "the herdr listing"] : unread };
}

/**
 * #3486: EVERY CLAIMED ROW AS A CANDIDATE FOR THE OUTCOME CLOCK: the age runs from the NEWEST claim record (`claimRecordOf`, which is the claim and
 * not a release) and nothing but the row closing stops it. `claimedComments` is `readClaimedRowComments`'s page; a claimed row it does not carry, or
 * one with no claim record, is `since: null` -- an unknown, never young. The reason is `held` for a row carrying a `hold:` label and `claimed` otherwise,
 * and, when `holders` is given (slice 2b), the idle shape the row is in (`idleShapeOf`), which also gives the row ITS OWN bound, `OVERDUE_IDLE_CLAIM_MINUTES`
 * (#3569). `unknown` is why a shape could not be told, for `unread`.
 * @param openRows the open rows the tick read
 * @param claimedComments the comments of the claimed rows, one entry per row
 * @param holders whom the claimed rows are held by, when the caller asks
 */
function claimedRowReadings(openRows: any[], claimedComments: any[], holders?: Holders): { items: import("../../org-health/overdue-readings.types.ts").OverdueCandidate[]; unknown: string[]; } {
  const commentsOf = new Map(claimedComments.map((row) => [Number(row.number), row.comments ?? []]));
  const unknown: string[] = [];
  const items = openRows.filter((row) => labelsOf(row).includes(CLAIM_LABEL)).map((row) => {
    const shape = holders === undefined ? null : idleShapeOf(row, holders);
    if (shape !== null && "unknown" in shape) unknown.push(shape.unknown);
    const base = labelsOf(row).some((label) => label.startsWith("hold:")) ? "held" : "claimed";
    const item = { kind: "row" as const, number: row.number, reason: base, owner: sessionOf(row), since: claimRecordOf(commentsOf.get(Number(row.number)) ?? [])?.at ?? null };
    return shape !== null && "reason" in shape ? { ...item, reason: shape.reason, boundMinutes: OVERDUE_IDLE_CLAIM_MINUTES } : item;
  });
  return { items, unknown };
}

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
 * ONE CLAIMED ROW'S IDLE SHAPE: `{ reason }` when its holder is idle on a row nothing has moved, with NO wait the gate can read, naming why; `{ unknown }` when
 * the listing could not say whether the holder is idle (a refused or partial one -- never a clear and never a trip); `null` when the row is not in
 * question or its holder is working, waiting on a declared field, gone, or A STANDING SEAT (`familyNumber` is `null` for it: a standing seat idle between
 * orders is waiting for its next one, the normal state and not a stall, #3569). `idleSince` is the row's last move, so `idleClaimantReading`'s stall is "idle
 * NOW and nothing has moved for the bound": herdr keeps no history, so the real idle run is at least as short, and a holder that is BUSY now is never named.
 * THE HOLDER'S PULL REQUESTS ARE PASSED (#3569), so a review requested, checks pending, an approval the queue owns, `awaiting-evidence` and a `hold:` read as
 * the wait they are rather than as `pr-owned` silence; the two clocks stay separate (the pull request is its own item at its own bound).
 * @param row one claimed row of the tick's open rows
 * @param holders the claim moves, the herdr listing and the clock the tick holds
 */
function idleShapeOf(row: any, holders: Holders): { reason: string; } | { unknown: string; } | null {
  const touched = untouchedMoves(row.number, holders);
  const holder = sessionOf(row);
  if (touched === null || holder === null || familyNumber(holder) === null) return null;
  const reading = idleClaimantReading({ session: holder, waitKinds: waitKindsOf(row, holder, holders.now), prs: touched.moves.openPrs },
    { now: holders.now, agents: holders.agents, idleSince: touched.lastMove });
  if (reading.kind === "unknown") return { unknown: reading.why };
  return reading.kind === "stall" ? { reason: idleReasonOf(row, touched.moves) } : null;
}

/**
 * WHY AN IDLE HOLDER WITH NO READABLE WAIT IS NAMED: `wait-premise-gone` when the row still carries a `Not-before:` that `waitingOn` no longer holds (the
 * field is in the past, and it names the CAUSE, so it is asked first), `never-started` for a claim with no commit, push, comment or pull request of the
 * holder's, and `idle-no-wait` for every other holder that has moved before and then stopped with nothing declared.
 * @param row the claimed row, whose body may carry a `Not-before:` date
 * @param moves the holder's moves on the row
 * @param moves.commit the holder's last commit, `null` when it made none
 * @param moves.push the holder's last push, `null` when it made none
 * @param moves.comment the holder's last comment, `null` when it made none
 * @param moves.openPrs the holder's open pull requests
 */
function idleReasonOf(row: any, { commit, push, comment, openPrs }: ClaimMoves): string {
  if (notBeforeDate(row.body) !== null) return IDLE_CLAIM_REASON.WAIT_PREMISE_GONE;
  const neverStarted = commit === null && push === null && comment === null && openPrs.length === 0;
  return neverStarted ? IDLE_CLAIM_REASON.NEVER_STARTED : IDLE_CLAIM_REASON.NO_WAIT;
}

/**
 * The reasons an idle claimed row is NAMED for, besides `claimed` and `held`. A LABEL on the alarm and never a condition for raising it. `NO_WAIT` (#3569) is
 * the general one: the holder is idle, nothing has moved for the bound, and it declares NO wait the gate can read (a row field, or a kind on a pull request
 * it owns), whether or not it once moved -- the two named shapes are the cases where the CAUSE is known.
 */
export const IDLE_CLAIM_REASON = Object.freeze({ NEVER_STARTED: "never-started", WAIT_PREMISE_GONE: "wait-premise-gone", NO_WAIT: "idle-no-wait" });

/**
 * The wait kinds a claimed row DECLARES as fields, which `idleClaimantReading` counts: `claim-stall-tick.ts`'s `declaredWaitOf` plus its open `blockedBy`
 * edges, restated because that function is not exported and the file is not this row's Region. `answer:<the holder>` is not the holder's wait.
 * THE TICK'S `now` DECIDES WHETHER A `Not-before:` HOLDS, never the wall clock (`waitingOn` defaults to it), or a clock handed a time reads another day's wait.
 * @param row the claimed row
 * @param holder the holder's session, `null` when the row names none
 * @param now the tick's clock, in epoch milliseconds
 */
function waitKindsOf(row: any, holder: string | null, now: number): string[] {
  const today = todayIso(new Date(now));
  const waiting = waitingOn({ ...row, blockedBy: { nodes: [] } }, today, now) ?? fleetWaitingOn(row, today, now);
  const noKinds = waiting === null || (waiting.kind === "answer" && waiting.session === holder);
  const kind = noKinds ? [] : [waiting.kind === "date" ? "not-before" : waiting.kind];
  return [...kind, ...(labelsOf(row).includes(NEEDS_CHAIRMAN_LABEL) ? ["chairman"] : []), ...(openBlockers(row).length > 0 ? ["blocked-by"] : [])];
}

/**
 * #3486: EVERY OPEN PR AS A CANDIDATE FOR THE OUTCOME CLOCK, whatever state it is in -- held, drafted, armed, red, conflicted: NOTHING IS FILTERED OUT,
 * which is the point (the classifier's two "not a stall" answers used to drop exactly the PRs whose reason had gone). THE REASON IS `stallReasonOf`'s,
 * the same function that decides who is ordered, and it is only a LABEL on the alarm. The clock starts at the PR's `createdAt` and costs NO read:
 * `pr list` already carries it, where the quiet-time version it replaced asked one `gh api` call per quiet PR for the head commit's date. A PR with
 * no `createdAt` is `since: null`, an unknown and not an age.
 * @param prs the open pull requests
 * @param required the checks the gate requires, `null` when unknown
 * @param opts the clock
 * @param opts.now the tick's clock, in epoch milliseconds
 */
export function stalledPrFacts(prs: any[], required: string[] | null, { now }: { now: number; }): import("../../org-health/overdue-readings.types.ts").OverdueCandidate[] {
  return prs.map((pr) => {
    const owner = ownerOfPr(pr);
    return { kind: "pr", number: pr.number, reason: stallReasonOf(pr, required, now), owner: owner.source === "ceo" ? null : owner.session,
      since: epochOrNull(pr.createdAt) };
  });
}

/**
 * #3486: WHOM THE CLAIMED ROWS ARE HELD BY, for `overdueFacts`: the claim-stall tick's moves (`decideArgs.claimFacts`; `undefined` is a caller that did not
 * ask, so the rows are named `claimed`/`held` only) and, only when some row is in question for the idle shapes, herdr's listing.
 * @param input the open rows and the claim facts
 * @param input.openRowsRead the open rows, `null` when refused
 * @param input.claimFacts the claim-stall tick's facts, `undefined` when the caller does not ask
 * @param input.now the tick's clock, in epoch milliseconds
 * @param input.readHolderAgents reads the herdr listing
 */
export function holdersForClock({ openRowsRead, claimFacts, now, readHolderAgents }: {
        openRowsRead: any[] | null; claimFacts: import("../claim-stall-tick/claim-row-readings.types.ts").ClaimFactsOfTick | null | undefined; now: number;
        readHolderAgents: typeof readAgents;
    }): Holders | undefined {
  if (claimFacts === undefined) return undefined;
  const moves = claimFacts?.moves ?? null;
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
function untouchedMoves(number: number, holders: Holders): { moves: ClaimMoves; lastMove: number; } | null {
  const moves = holders.moves?.get(Number(number));
  if (moves === undefined || moves.mergedAt !== null) return null;
  const lastMove = Math.max(...[moves.claimedAt, moves.comment, moves.commit, moves.push].filter((at) => at !== null));
  return holders.now - lastMove >= IDLE_CLAIM_MS ? { moves, lastMove } : null;
}

const IDLE_CLAIM_MS = OVERDUE_IDLE_CLAIM_MINUTES * 60_000;
