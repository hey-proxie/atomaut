/**
 * Split out of `src/work-gate/org-health.ts` so every part stays within 500 lines (max-lines burndown, module 52 declarations).,Moved: ALSO_TRIPPED, CLOCK_OWES, CLOCK_STATE, ClaimMoves, Holders, IDLE_CLAIM_MS, IDLE_CLAIM_REASON, LandedFactsSeams, MS_PER_MINUTE, accessSeamsOf, adopterFacingDeclared, alsoTrippedOf, applyHoldLifts, boardTruthEffect, boardTruthFact, boardTruthNow, boardTruthOf, capturesReadAt, claimedRowFacts, claimedRowReadings, clockRowOf, clockRowState, countedClockRows, factOrNothing, greenCountWithLapsedHoldsLifted, holdersForClock, idleFact, idleReasonOf, idleShapeOf, labelledAtOf, landedFactsOf, lastMerge, liftResolvedHolds, liftableWaits, liftedWaits, milestoneClockFact, needsHolderAgents, noRead, overdueFacts, postBoardTruth, readBoardGh, readBoardTruthAudit, readProseAndOrder, shelvedCircleFact, shelvingListOf, teamAccessRead, toolAgreementFact, untouchedMoves, waitStanding, withAlsoTripped, withoutHeld, workThatCouldLand. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { REPO_CHECKOUT } from "./reads.ts";
import { labelsOf, sessionOf } from "./vocabulary.ts";
import { defaultRun, repoNow } from "./reads/read-memo-and-exit.ts";
import { shouldBeMerging } from "./causes/pr-checks.ts";
import { redPrFacts } from "./tick.ts";
import { partitionUnclaimed } from "./causes/rows-claims.ts";
import { declaredRegionFiles } from "../region-paths.ts";
import { READY_LABEL, CLAIM_LABEL } from "../claim-labels.ts";
import { claimRecordOf } from "../claim-record.ts";
import { idleClaimantReading } from "../idle-claimant.ts";
import { familyNumber } from "../arm-pr.ts";
import { readAgents } from "../herdr-agents.ts";
import { answerLabelRefusal } from "../answer-label-guard.ts";
import {
  boardTruthAudit, readBoardFacts, postDaysTable, proseAudit, readProseFacts,
} from "../board-truth-audit.ts";
import { editionDay } from "../board-discussion.ts";
import { idleWithOpenRowsReading, IDLE_REASONS } from "../idle-with-open-rows.ts";
import { notBeforeDate } from "../waiting-condition.ts";
import { ANSWER_PREFIX, SESSION_PREFIX, LANE_PREFIX } from "../project-vocabulary.ts";
import { PRIMARY_MILESTONE_LINE } from "../org-health/thresholds.ts";
import { primaryStandingSince, readTeamAccess } from "../org-health/sweep-readings.ts";
import { shelvedCircles } from "../org-health/board-truth-and-access-readings.ts";
import { declaredClosedRows } from "../row-claim/file-overlap-rule.ts";
import { holdersOf, holdExcused } from "../pr-hold-state.ts";
import { withoutHold } from "../red-pr.ts";
import { subjectRef } from "../review-attribution.ts";
import { liftableHolds } from "../wait-condition.ts";
import { rows } from "../plugins/rows.ts";
import { attempt } from "../lib/attempt.ts";
import {
  OVERDUE_IDLE_CLAIM_MINUTES, adopterRowKind, boardRowsOf, declaredRepoKeys, engineerSeats,
  epochOrNull, readFleetCaptures, readLabelFacts, releaseHoldViaModule, reviewGatedFacts,
  stalledPrFacts, waitKindsOf, waitTickFacts,
} from "./org-health-m1.ts";
import type { BoardTruthInput, OrgHealthIo } from "./org-health-m1.ts";

const IDLE_CLAIM_MS = OVERDUE_IDLE_CLAIM_MINUTES * 60_000;

/**
 * The reasons an idle claimed row is NAMED for, besides `claimed` and `held`. A LABEL on the alarm and never a condition for raising it. `NO_WAIT` (#3569) is
 * the general one: the holder is idle, nothing has moved for the bound, and it declares NO wait the gate can read (a row field, or a kind on a pull request
 * it owns), whether or not it once moved -- the two named shapes are the cases where the CAUSE is known.
 */
export const IDLE_CLAIM_REASON = Object.freeze({ NEVER_STARTED: "never-started", WAIT_PREMISE_GONE: "wait-premise-gone", NO_WAIT: "idle-no-wait" });

/**
 * `moves` is the claim-stall tick's reading of every claimed row (`ClaimFactsOfTick.moves`; `null` when that tick evaluated none), `agents` herdr's own
 * workspace listing (`null` when herdr could not be asked).
 */
export type Holders = { moves: Map<number, ClaimMoves> | null, agents: {label: string, status: string}[] | null, now: number };

export type ClaimMoves = import("./claim-stall-tick.ts").ClaimMoves;

export function claimedRowFacts(openRows: any[], claimedComments: any[], holders?: Holders): import("../org-health/overdue-readings.ts").OverdueCandidate[] {
  return claimedRowReadings(openRows, claimedComments, holders).items;
}

/** The facts a last-merge read becomes: a bare time (what a caller that names no repository hands back) or `{ at, repo }`. */
export const lastMerge = (read: number | { at: number; repo: string; } | null): { lastMergedAt: number | null; lastMergedIn: string | null; } => (read !== null && typeof read === "object" ? { lastMergedAt: read.at, lastMergedIn: read.repo } : { lastMergedAt: read, lastMergedIn: null });

export const MS_PER_MINUTE = 60_000;

/** #4295: THE `ALSO TRIPPED` LINE `orgHealthOrders` ends a prompt with, read and rewritten here because the exact start can change whether the milestone clock is among them. */
const ALSO_TRIPPED = /\nALSO TRIPPED \(\d+\): ([^\n]*)\.$/;

export const alsoTrippedOf = (prompt: string) => ALSO_TRIPPED.exec(prompt)?.[1].split(", ") ?? [];

export const withAlsoTripped = (prompt: string, signals: string[]) =>
  prompt.replace(ALSO_TRIPPED, "") + (signals.length === 0 ? "" : `\nALSO TRIPPED (${signals.length}): ${signals.join(", ")}.`);

/**
 * #4045: READ THE BOARD AGAINST REALITY AND POST THE DAY'S TABLE: the gate's `readBoardTruth`. The closed rows, the merged PRs and the herdr listing are read here (each a
 * refused read is `null`, unread); everything else is the tick's. THE POST IS BEST EFFORT AND NEVER STOPS THE TICK: a failure is said on stderr (the next tick asks again,
 * since the record is the state) and the audit is returned all the same, because the signal does not depend on the post.
 */
export function boardTruthNow({ openRowsRead, claimedComments, waitFacts, now }: BoardTruthInput, { repo = repoNow(), run = defaultRun, agents = readAgents, post = postDaysTable, log = (line) => process.stderr.write(`${line}\n`) }: { repo?: string; run?: (args: string[]) => string; agents?: typeof readAgents; post?: typeof postDaysTable; log?: (line: string) => void; } = {}) {
  const audit = readBoardTruthAudit({ openRowsRead, claimedComments, waitFacts, now }, { repo, run, agents });
  postBoardTruth(audit, { now, repo, run, post, log });
  return audit;
}

/**
 * agent-org#1209 (read step): THE AUDIT OF THE BOARD AGAINST REALITY, with NO POST. The closed rows, the merged PRs and the herdr listing are read here, each a refused
 * read is `null`, unread. `postBoardTruth` is the step that posts what this returns; `boardTruthNow` is the two in order, as the gate has always called it.
 */
export function readBoardTruthAudit({ openRowsRead, claimedComments, waitFacts, now }: BoardTruthInput, { repo = repoNow(), run = defaultRun, agents = readAgents }: { repo?: string; run?: (args: string[]) => string; agents?: typeof readAgents; } = {}) {
  const { openRows, commentsComplete } = boardRowsOf(openRowsRead, claimedComments);
  const read = readBoardFacts(repo, { run, agents, now, openRows, waitFacts });
  return boardTruthAudit(commentsComplete ? read : { ...read, liveSessions: null });
}

/** agent-org#1225: the board truth step `boardTruthNow` always was, from the reads: the audit, then the post. */
export function boardTruthEffect(gh: ReturnType<typeof readBoardGh>, { now, waitFacts }: BoardTruthInput, { repo = repoNow() }: { repo?: string; } = {}) {
  const audit = boardTruthOf(gh, waitFacts);
  postBoardTruth(audit, { now, repo });
  return audit;
}

/**
 * agent-org#1209 (effect step): POST THE DAY'S TABLE for `audit`, and label the prose findings' rows (`readProseAndOrder`, inside `postDaysTable`). BEST EFFORT: a failure
 * is said on `log` and never reaches the tick, since the next tick asks again.
 */
export function postBoardTruth(audit: ReturnType<typeof boardTruthAudit>, { now, repo = repoNow(), run = defaultRun, post = postDaysTable, log = (line) => process.stderr.write(`${line}\n`) }: { now: number; repo?: string; run?: (args: string[]) => string; post?: typeof postDaysTable; log?: (line: string) => void; }): void {
  const posted = attempt(() => post({ audit, day: editionDay(new Date(now)), repo, run, now, readProse: readProseAndOrder({ repo, log }) }));
  if (!posted.ok) log(`board-truth: the day's table was not posted (${posted.error instanceof Error ? posted.error.message.split("\n")[0] : posted.error}); the next tick asks again`);
}

/**
 * #4250: THE FLAG SENDS THE ORDER. A handoff written as a sentence (`handoff-in-prose`) or a reading with no `Defect-row:` line moves nobody from a table read once a day, so each finding's
 * row gets `answer:<route>` (`proseAudit` raises exactly those two questions; the session the comment's first words name, else the row's owner), ONCE per row and route however many comments name it. This wraps `readProseFacts` because
 * `postDaysTable` calls it exactly once per edition day, after its ask finds the table absent: a second tick that finds the table posted reads no comments and labels nothing. THE LABEL GOES
 * BEFORE THE TABLE and `POST /issues/{n}/labels` is idempotent (and creates a label that does not exist yet, which `--add-label` refuses), so a table that fails to post is retried
 * without a second label. An unreadable comment list is `null` and labels nothing, as it posts no table. One label that is refused is said on `log` and the rest still go.
 * #4679: EVERY LABEL ASKS `answerLabelRefusal` FIRST. The comment read covers ALL rows of the last day, closed ones included, and `followedUp` counts only the same author's label within 15
 * minutes, so each edition day re-raised handoffs already answered and cleared: 56 `answer:` labels on closed and answered rows at 2026-10-09T23:00Z, each waking its owner with nothing to answer.
 * A closed row, a row whose newest comment asks that session nothing, a row already labelled since its newest comment, and a row that could not be read are each said on `log` and not labelled.
 */
function readProseAndOrder({ repo, log }: { repo: string; log: (line: string) => void; }): typeof readProseFacts {
  return (input) => {
    const prose = readProseFacts(input);
    if (prose === null) return null;
    const audited = proseAudit(prose);
    const owed = new Map(audited.findings.map((f) => [`${f.number} ${f.route}`, f]));
    for (const { number, route } of owed.values()) {
      const facts = readLabelFacts({ run: input.run, repo, number });
      const refusal = facts === null ? "the row's state and newest comment could not be read" : answerLabelRefusal({ ...facts, session: route, labelledAt: labelledAtOf(prose, number, route) });
      if (refusal !== null) { log(`board-truth: ${ANSWER_PREFIX}${route} was not added to #${number}: ${refusal}`); continue; }
      const added = attempt(() => rows().addLabelToRowByApi({ repo, number, label: `${ANSWER_PREFIX}${route}`, run: input.run }));
      if (!added.ok) log(`board-truth: ${ANSWER_PREFIX}${route} was not added to #${number} (${added.error instanceof Error ? added.error.message.split("\n")[0] : added.error})`);
    }
    return prose;
  };
}

/** The times `answer:<session>` was added to the row, from the `labeled` events `readProseFacts` already read for every row holding a handoff. */
const labelledAtOf = (prose: { proseEvidence?: { labelEvents: { number: number; label: string; createdAt: string; }[]; } | null; }, number: number, session: string): string[] =>
  (prose.proseEvidence?.labelEvents ?? []).filter((e) => e.number === number && e.label === `${ANSWER_PREFIX}${session}`).map((e) => e.createdAt);

/** agent-org#1225: THE AUDIT `readBoardTruthAudit` returns, from the reads `readBoardGh` made and the `waitFacts` the lifts left (the same two choices: no comments complete, no live sessions). */
export function boardTruthOf({ commentsComplete, facts }: ReturnType<typeof readBoardGh>, waitFacts: BoardTruthInput["waitFacts"]) {
  const read = { ...facts, waitFacts };
  return boardTruthAudit(commentsComplete ? read : { ...read, liveSessions: null });
}

/**
 * agent-org#1225: THE BOARD'S GH READS, ASKED AHEAD OF THE LIFTS. `readBoardFacts` makes the closed rows, the merged pull requests and the herdr listing; it only CARRIES
 * `waitFacts`, so that input (which waits on the lifts, an effect) is left out here and given to `boardTruthOf`. `agents` is the listing the caller already read, so the wave's rehearsal does not read herdr twice.
 */
export function readBoardGh({ openRowsRead, claimedComments, now, repo, run, agents }: { openRowsRead: any[]; claimedComments?: any[] | null; now: number; repo: string; run: (args: string[]) => string; agents: () => ReturnType<typeof readAgents>; }) {
  const { openRows, commentsComplete } = boardRowsOf(openRowsRead, claimedComments);
  return { commentsComplete, facts: readBoardFacts(repo, { run, agents, now, openRows, waitFacts: null }) };
}

/**
 * The real captures read at an instant, the default for `readCaptures`.
 * @param at the instant to read the fleet's captures at
 */
export const capturesReadAt = (at: number) => readFleetCaptures({ now: at });

/** The real team-level read, the default for `teamAccess` (#3634). */
export const teamAccessRead = () => readTeamAccess(defaultRun);

/**
 * The access and release readers with their defaults applied: the seam half `ioSeamsOf` spreads into the tick's seams.
 *
 * @param io the tick's injected readers, as the caller gave them
 */
export function accessSeamsOf(io: OrgHealthIo) {
  const { readToolAgreement = noRead, readNodeStrips = noRead, readReleaseRuns = noRead, readReleaseFailures = noRead, raiseReleaseIncidents = noRead, readFleetBuildIncident = noRead, readReleaseBehind = noRead } = io;
  return { readToolAgreement, readNodeStrips, readReleaseRuns, readReleaseFailures, raiseReleaseIncidents, readFleetBuildIncident, readReleaseBehind };
}

/** The seam readers that ask nothing: the default for every reader the io did not name (#3533 and friends). */
export const noRead = () => undefined;

/** The landed facts' readings: the reads, the decision's args, and the waits' standing. */
type LandedFactsSeams = Readonly<{
  prs: any[]; prsRead: any[] | null; readyRead: any[] | null; openRowsRead: any[] | null; claimedComments: any[] | null | undefined; decideArgs: any; decided: any[];
  held: { subject: string; }[] | undefined; holdStands: ((pr: any) => boolean) | undefined; stale: import("../wait-condition.ts").StaleWait[];
  required: any; claimFacts: any; readHolderAgents: typeof readAgents; now: number; primaryDrift: any; claimRefusals: any;
}>;

/**
 * The landed facts: what could land (#2996), the red PRs, the review-gated ones, the overdue rows, the claim refusals, the
 * primary drift and when it has stood since. PURE.
 *
 * @param seams the reads, the decision's args, and the waits' standing
 */
export function landedFactsOf(seams: LandedFactsSeams) {
  const { prs, prsRead, readyRead, decideArgs, decided, held, holdStands, stale } = seams;
  return {
    work: prsRead !== null && readyRead !== null ? workThatCouldLand(decideArgs, { holdStands, stale }) : null,
    redPrs: prsRead === null ? null : redPrFacts(withoutHeld(prs, held), decided, { holdStands }),
    reviewGated: prsRead === null ? null : reviewGatedFacts(withoutHeld(prs, held), decided, seams.required),
    overdue: overdueFacts({ prsRead, openRowsRead: seams.openRowsRead, claimedComments: seams.claimedComments, required: seams.required, now: seams.now, holders: holdersForClock({ openRowsRead: seams.openRowsRead, claimFacts: seams.claimFacts, now: seams.now, readHolderAgents: seams.readHolderAgents }) }),
    refusals: seams.claimRefusals ?? null,
    drift: seams.primaryDrift ?? null,
    primarySince: primaryStandingSince(seams.primaryDrift ?? null, { root: REPO_CHECKOUT }),
  };
}

/**
 * #4045: THE `boardTruth` FACT, from the rows the tick already read. OMITTED when the caller passes no open rows (it does not ask), `null` when the open-row read was
 * refused (unknown, never "nothing disagrees"), else the audit `read` makes.
 */
export function boardTruthFact({ openRowsRead, ...rest }: Omit<BoardTruthInput, "openRowsRead"> & { openRowsRead: any[] | null | undefined; }, read: (input: BoardTruthInput) => ReturnType<typeof boardTruthAudit> | null | undefined): { boardTruth?: ReturnType<typeof boardTruthAudit> | null; } {
  if (openRowsRead === undefined) return {};
  const audit = openRowsRead === null ? null : read({ openRowsRead, ...rest });
  return audit === undefined ? {} : { boardTruth: audit };
}

/**
 * #3486: THE OUTCOME CLOCK'S FACTS: the PRs and, when the tick holds the claimed rows' comments, the rows. `claimedComments` is `undefined` for a caller
 * that does not ask (silent: the rows are not clocked), and `null` for a refused read (a stated unknown). An open list that was refused clocks
 * nothing and says so; a refused PR list is `items: null`. `holders` (slice 2b) is whom the rows are held by: omitted, the rows are named `claimed`/`held`
 * only; `moves: null` is a claim-stall tick that read no claim, and a listing herdr could not give is `unread` -- said when some row needed it.
 */
export function overdueFacts({ prsRead, openRowsRead, claimedComments, required, now, holders }: { prsRead: any[] | null; openRowsRead: any[] | null; claimedComments?: any[] | null; required: string[] | null; now: number; holders?: Holders; }): { items: import("../org-health/overdue-readings.ts").OverdueCandidate[] | null; unread: string[]; } {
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
 */
function claimedRowReadings(openRows: any[], claimedComments: any[], holders?: Holders): { items: import("../org-health/overdue-readings.ts").OverdueCandidate[]; unknown: string[]; } {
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
 * ONE CLAIMED ROW'S IDLE SHAPE: `{ reason }` when its holder is idle on a row nothing has moved, with NO wait the gate can read, naming why; `{ unknown }` when
 * the listing could not say whether the holder is idle (a refused or partial one -- never a clear and never a trip); `null` when the row is not in
 * question or its holder is working, waiting on a declared field, gone, or A STANDING SEAT (`familyNumber` is `null` for it: a standing seat idle between
 * orders is waiting for its next one, the normal state and not a stall, #3569). `idleSince` is the row's last move, so `idleClaimantReading`'s stall is "idle
 * NOW and nothing has moved for the bound": herdr keeps no history, so the real idle run is at least as short, and a holder that is BUSY now is never named.
 * THE HOLDER'S PULL REQUESTS ARE PASSED (#3569), so a review requested, checks pending, an approval the queue owns, `awaiting-evidence` and a `hold:` read as
 * the wait they are rather than as `pr-owned` silence; the two clocks stay separate (the pull request is its own item at its own bound).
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
 */
function idleReasonOf(row: any, { commit, push, comment, openPrs }: ClaimMoves): string {
  if (notBeforeDate(row.body) !== null) return IDLE_CLAIM_REASON.WAIT_PREMISE_GONE;
  const neverStarted = commit === null && push === null && comment === null && openPrs.length === 0;
  return neverStarted ? IDLE_CLAIM_REASON.NEVER_STARTED : IDLE_CLAIM_REASON.NO_WAIT;
}

/**
 * #3486: WHOM THE CLAIMED ROWS ARE HELD BY, for `overdueFacts`: the claim-stall tick's moves (`decideArgs.claimFacts`; `undefined` is a caller that did not
 * ask, so the rows are named `claimed`/`held` only) and, only when some row is in question for the idle shapes, herdr's listing.
 */
function holdersForClock({ openRowsRead, claimFacts, now, readHolderAgents }: {
        openRowsRead: any[] | null; claimFacts: import("./claim-stall-tick.ts").ClaimFactsOfTick | null | undefined; now: number;
        readHolderAgents: typeof readAgents;
    }): Holders | undefined {
  if (claimFacts === undefined) return undefined;
  const moves = claimFacts?.moves ?? null;
  return { moves, now, agents: openRowsRead !== null && needsHolderAgents(openRowsRead, moves, now) ? readHolderAgents() : null };
}

/**
 * Whether the herdr listing is NEEDED: some claimed row is in question for the idle shapes. A quiet org, and a tick whose claims are all moving or own a
 * pull request, makes no herdr call (`work-gate.ts` pays for a read only when a condition derived from rows in hand asks for it).
 */
export function needsHolderAgents(openRows: any[], moves: Map<number, ClaimMoves> | null, now: number) {
  return openRows.some((row) => labelsOf(row).includes(CLAIM_LABEL) && untouchedMoves(row.number, { moves, agents: null, now }) !== null);
}

/**
 * The moves of a claimed row that is IN QUESTION for the idle shapes: read, not merged and untouched for `OVERDUE_IDLE_CLAIM_MINUTES`. A row owning a pull
 * request IS in question since #3569 (it used to be `pr-owned` and so never read): the holder's wait on that pull request is a fact `idleClaimantReading`
 * can read, and a holder idle on one with none is the stall. `null` for any row outside that, so neither the herdr listing nor a reading is spent on it.
 */
function untouchedMoves(number: number, holders: Holders): { moves: ClaimMoves; lastMove: number; } | null {
  const moves = holders.moves?.get(Number(number));
  if (moves === undefined || moves.mergedAt !== null) return null;
  const lastMove = Math.max(...[moves.claimedAt, moves.comment, moves.commit, moves.push].filter((at) => at !== null));
  return holders.now - lastMove >= IDLE_CLAIM_MS ? { moves, lastMove } : null;
}

/**
 * The gate's own B4 / branch shelving list, `number -> reason`: what `partitionUnclaimed` withholds from the ready rows this tick. Read once per tick and shared by the idle reading (#3943) and the circle reading (#4401).
 */
export function shelvingListOf({ readyRows, prFiles, rowBranches, openRows }: { readyRows: any[]; prFiles: any[]; rowBranches: any; openRows: any; }): Map<number, string> {
  return new Map(partitionUnclaimed(readyRows, prFiles, { rowBranches, openRows }).blocked.map((b) => [b.number, b.reason]));
}

/**
 * #3943: THE IDLE READING over the rows and the gate's own offer, both already in hand. A tick whose pull-request or Ready read was refused cannot say which
 * rows the gate shelves, so it says UNREAD (`shelved` is `null`): every ready row would otherwise read as `READY_UNOFFERED`, a false defect.
 */
export function idleFact({ openRowsRead, prsRead, readyRead, shelved, now }: { openRowsRead: any[] | null; prsRead: any[] | null; readyRead: any[] | null; shelved: Map<number, string> | null; now: number; }) {
  if (openRowsRead === null) return idleWithOpenRowsReading({ now, engineers: null, openRows: null });
  if (prsRead === null || readyRead === null || shelved === null) return { kind: "unread" as const, why: "the gate's own offer could not be read, so which ready rows it withholds is not known" };
  return idleWithOpenRowsReading({ now, engineers: engineerSeats(openRowsRead), openRows: openRowsRead, shelved });
}

/**
 * #4401: THE CIRCLE READING over the same shelving list, the open pull requests of every declared repository (`keyedPrsRead` is the others', tagged `repo`) and the open rows. `null` is a refused read of any of them: unknown, never clear.
 * A keyed pull request carries no check rollup here, so it is read as red only if it is held or parked too.
 */
export function shelvedCircleFact({ openRowsRead, prsRead, keyedPrsRead, shelved }: { openRowsRead: any[] | null; prsRead: any[] | null; keyedPrsRead: any[]; shelved: Map<number, string> | null; }) {
  if (openRowsRead === null || prsRead === null || shelved === null) return null;
  return shelvedCircles({ shelved, prs: [...prsRead, ...keyedPrsRead], rows: openRowsRead });
}

/**
 * #4231: WHAT AN IDLE REASON IS CALLED IN THE MILESTONE ALARM, and who owes the row's next move when the reason alone says. A `lane:<owner>` label outranks both (`ceo`'s epic is `ceo`'s),
 * and an answer owed names its session. Every reason this table lacks is printed as `IDLE_REASONS` spells it, and owed by `product-manager`, the first reader for rows.
 */
const CLOCK_STATE: Readonly<Record<string, string>> = Object.freeze({ [IDLE_REASONS.READY_UNOFFERED]: "ready, unclaimed", [IDLE_REASONS.SHELVED]: "ready, shelved by the gate" });

const CLOCK_OWES: Readonly<Record<string, (suffix: string) => string>> = Object.freeze({
  [IDLE_REASONS.BLOCKED_BY]: (suffix) => `the owner of ${suffix}, the blocking row`,
  [IDLE_REASONS.ANSWER_OWED]: (suffix) => suffix,
  [IDLE_REASONS.WAITING_FOR]: () => "the session that set the wait",
});

/**
 * #4231: THE PRIMARY MILESTONE'S CLOCK FACT, from the open rows and pull requests the tick already read. THE MILESTONE IS DATA: the one whose description carries the `Primary: yes` line, found through
 * the `milestone` field of the open-row read, so a milestone with no open row is not seen here and reads as "no open row belongs to a primary milestone". A refused open-row read is `null` (unknown),
 * a refused pull-request list is `prsClose: null`. A pull request counts for the rows it DECLARES it closes (`Closes #n`, the merge-blocking field, read by the one reader the claim uses), in the
 * repository whose rows they are: the keyed code repositories' pull requests count too, since a row of this tracker is built in `agent-org`.
 * It carries no `endedAt`: `orgHealthReadings` fills it from the last merge the tick read (`lastMergedAt`), which is ONE PROXY FOR TWO EVENTS and not the milestone's own: it is later than the
 * milestone's last claim or pull request ending whenever anything else merged since, so it errs SILENT, never loud. It stays out of this call so the tick's merge read keeps ONE caller (#4047).
 * #4378: ONLY ADOPTER-FACING ROWS ARE COUNTED when `declaration` says which repositories are (`countedClockRows`); omitted, or declaring none, every open row of the milestone is counted as before.
 */
export function milestoneClockFact({ openRowsRead, prsRead, keyedPrsRead = [], now, declaration }: { openRowsRead: any[] | null; prsRead: any[] | null; keyedPrsRead?: any[]; now: number; declaration?: Parameters<typeof adopterRowKind>[1]; }): Omit<import("../org-health/fleet-build-readings.ts").MilestoneClockFact, "endedAt"> | null {
  if (openRowsRead === null) return null;
  const marked = new Map(openRowsRead.map((row) => row.milestone).filter((m) => m && PRIMARY_MILESTONE_LINE.test(String(m.description ?? ""))).map((m) => [Number(m.number), String(m.title ?? "")]));
  const primaries = [...marked].map(([number, title]) => ({ number, title }));
  const rows = primaries.length === 1 ? openRowsRead.filter((row) => Number(row.milestone?.number) === primaries[0].number).flatMap((row) => countedClockRows(row, now, declaration)) : [];
  const closing = (pr: any) => declaredClosedRows(pr.body, { prRepo: pr.repo ?? repoNow() });
  return { primaries, rows, prsClose: prsRead === null ? null : [...prsRead, ...keyedPrsRead].flatMap(closing) };
}

/**
 * #4378: ONE OPEN ROW OF THE PRIMARY MILESTONE AS THE CLOCK COUNTS IT -- `[]` for a row that reads as org (it neither holds the alarm quiet nor makes it fire), the row for an adopter-facing one, and for a row
 * whose Region cannot be read a row with NO creation time, which is how `milestoneClockReading` already says unknown: it is never counted as product. An `epic` is the milestone's own container and carries no Region, so
 * it is not classified. Dormant (`declaration` omitted, or no `adopterFacing` declared) it is the row as before.
 */
function countedClockRows(row: any, now: number, declaration: Parameters<typeof adopterRowKind>[1] | undefined): import("../org-health/fleet-build-readings.ts").ClockRow[] {
  const counted = clockRowOf(row, now);
  if (declaration === undefined || !adopterFacingDeclared(declaration) || counted.epic) return [counted];
  const { kind, unreadable } = adopterRowKind(declaredRegionFiles(String(row.body ?? "")), declaration);
  if (kind === "adopter") return [counted];
  return unreadable ? [{ ...counted, createdAt: null, state: "Region unreadable, so not known to be adopter-facing" }] : [];
}

/**
 * #4378: WHETHER THE PROJECT HAS SAID WHICH OF ITS REPOSITORIES REACH AN ADOPTER. The primary-milestone rule below is dormant until a `dora` entry names `adopterFacing` (either value): a project that has
 * declared nothing is read exactly as before, because without the key #3820's `rowKind` is the only fact and it calls a docs-only Region org, which would take a real row out of the count.
 */
export const adopterFacingDeclared = (declaration: { dora: { repo: string; releasablePaths: string[]; adopterFacing?: boolean; }[]; }): boolean => declaration.dora.some((entry) => entry.adopterFacing !== undefined);

/**
 * #4231: ONE OPEN ROW OF THE PRIMARY MILESTONE AS THE CLOCK READS IT. Claimed is `session:*` OR a bare `in-progress`: an unnamed holder is not proof of an idle milestone (`idle-with-open-rows` reads
 * it the same way). The state is `idleWithOpenRowsReading`'s own, asked of this one row with no engineer roster: a row's reason for not being built is decided once, there.
 */
function clockRowOf(row: any, now: number): import("../org-health/fleet-build-readings.ts").ClockRow {
  return { ...clockRowState(row, now), epic: labelsOf(row).includes("epic") }; // the epic flag is for the NAMING (`milestoneClockReading` skips epics), not for the state
}

function clockRowState(row: any, now: number): Omit<import("../org-health/fleet-build-readings.ts").ClockRow, "epic"> {
  const labels = labelsOf(row);
  const createdAt = epochOrNull(row.createdAt);
  const claimed = labels.some((label) => label.startsWith(SESSION_PREFIX)) || labels.includes(CLAIM_LABEL);
  if (claimed) return { number: row.number, createdAt, claimed, state: "claimed", owes: "its claimant" };
  const idle = idleWithOpenRowsReading({ now, engineers: [], openRows: [row] });
  const lane = labels.filter((label) => label.startsWith(LANE_PREFIX)).map((label) => label.slice(LANE_PREFIX.length)).find((owner) => owner !== "any");
  const finding = idle?.kind === "idle" ? idle.findings[0] : undefined;
  if (finding === undefined) {
    const date = notBeforeDate(row.body);
    return { number: row.number, createdAt, claimed, state: date === null ? "date-held" : `date-held until ${date}`, owes: lane ?? "product-manager, who decides whether another row can start meanwhile" };
  }
  const suffix = finding.reason.slice(finding.kind.length);
  const state = `${CLOCK_STATE[finding.kind] ?? finding.kind.toLowerCase().replace(/_/g, " ")}${CLOCK_STATE[finding.kind] === undefined ? suffix : ""}`;
  return { number: row.number, createdAt, claimed, state, owes: lane ?? CLOCK_OWES[finding.kind]?.(suffix.trim()) ?? "product-manager" };
}

/** #3731: THE PULL REQUESTS THE GATE IS NOT WAKING ANYONE FOR. A held order names its pull request by the subject `redPrFacts` also keys on, so the one spelling excludes it. */
function withoutHeld(prs: any[], held: { subject: string; }[] | undefined) {
  if (held === undefined || held.length === 0) return prs;
  const subjects = new Set(held.map((h) => h.subject));
  return prs.filter((pr) => !subjects.has(`pr-${subjectRef(pr.repoKey, pr.number)}`));
}

/** #3533: THE FACT, OR NOTHING. `undefined` is a caller that does not ask (and a host that declares no tool): the key is then left out, and `orgHealthReadings` reads an omitted one as silent. */
export const toolAgreementFact = (read: ReturnType<typeof import("../org-health/board-truth-and-access-readings.ts").readToolAgreement>): { toolAgreement?: { now: number; result: any; } | null; } => (read === undefined ? {} : { toolAgreement: read });

/** THE FACT, OR NOTHING: `undefined` is a caller that does not ask (silent, the key left out), and `null` a refused read, which the signal says is unknown. */
export const factOrNothing = <K extends string, T>(key: K, read: T | undefined): Partial<Record<K, T>> =>
  (read === undefined ? {} : ({ [key]: read } as Record<K, T>));

/** #3364: THE WAIT READ AFTER THE GATE HAS LIFTED WHAT IT CAN, so the readings and the orders see only the stale waits a session still owes. `null` stays `null`. */
export function liftedWaits(waits: ReturnType<typeof waitTickFacts>, { now, release }: { now: number; release?: typeof releaseHoldViaModule; }) {
  return waits === null ? null : { ...waits, stale: liftResolvedHolds(waits.stale, { now, release }) };
}

/**
 * #3364: THE GATE LIFTS A HOLD WHOSE `Waiting-for: merged|closed` IS TRUE, instead of ordering a session to remove one label. Returns the stale waits that STILL
 * need a session: those `liftableHolds` leaves, and those whose release failed (so a failure falls back to today's order, as `performActions` does for a
 * refused `gh pr ready`, and says so on stderr). A lifted hold carries no label, so the next tick finds no stale wait for it.
 * #3479: a pull request of a repository the project declares is lifted too, released WITH its key; `declared` is the test's seam for which keys those are.
 */
export function liftResolvedHolds(stale: import("../wait-condition.ts").StaleWait[], { now, release = releaseHoldViaModule, log = (line) => process.stderr.write(line), declared = declaredRepoKeys() }: { now: number; release?: typeof releaseHoldViaModule; log?: (line: string) => void; declared?: ReadonlySet<string>; }): import("../wait-condition.ts").StaleWait[] {
  return applyHoldLifts(liftableWaits(stale, now, declared), { release, log });
}

/**
 * agent-org#1209 (effect step): RELEASE THE HOLDS `liftableWaits` NAMED, each through `release`, and log the lifts that held. Returns the stale waits that STILL
 * need a session, which is what `liftResolvedHolds` always returned: the ones `liftableWaits` left, and the lifts whose release failed.
 */
export function applyHoldLifts({ lifts, remaining }: { lifts: import("../wait-condition.ts").HoldLift[]; remaining: import("../wait-condition.ts").StaleWait[]; }, { release = releaseHoldViaModule, log = (line) => process.stderr.write(line) }: { release?: typeof releaseHoldViaModule; log?: (line: string) => void; } = {}): import("../wait-condition.ts").StaleWait[] {
  const failed = lifts.filter(({ item, holders }) => !holders.map((session) => release(item.number, session, item.repoKey)).every(Boolean));
  for (const { item, holders } of lifts.filter((lift) => !failed.includes(lift))) log(`DID lift-hold pr-${subjectRef(item.repoKey, item.number)} (${holders.join(", ")}) -- its Waiting-for is true; no session woken\n`);
  return [...remaining, ...failed.flatMap((failedLift) => failedLift.stale)];
}

/**
 * agent-org#1209 (read step): WHICH STALE WAITS THE GATE MAY LIFT, from the wait read alone. Nothing is released here, so a rehearsal that reads tells nothing
 * to the pull requests; `applyHoldLifts` is the step that releases what this names.
 */
export function liftableWaits(stale: import("../wait-condition.ts").StaleWait[], now: number, declared: ReadonlySet<string> = declaredRepoKeys()): { lifts: import("../wait-condition.ts").HoldLift[]; remaining: import("../wait-condition.ts").StaleWait[]; } {
  return liftableHolds(stale, now, declared);
}

/**
 * WHAT THE TICK'S WAIT READ SAYS TO THE REST OF IT: whether a hold still excuses (`undefined` when the read was refused, which leaves the label's own excuse
 * as it was) and the waits that stand although their condition is true.
 */
export function waitStanding(waits: ReturnType<typeof waitTickFacts>, now: number) {
  if (waits === null) return { holdStands: undefined, stale: [] };
  return { holdStands: (pr: any) => holdExcused(pr, { facts: waits.facts, now }), stale: waits.stale };
}

/**
 * WHAT COULD LAND, for `no-merge-while-work-exists`: the green PRs (a PR whose hold has stopped excusing counts as the mergeable one it would be with the hold
 * lifted, #2996) and the claimable Ready rows (a Ready row whose wait is stale counts as one the wait is hiding).
 */
function workThatCouldLand({ prs, required, readyRows, prFiles, rowBranches, openRows }: any, { holdStands, stale }: { holdStands?: (pr: any) => boolean; stale: import("../wait-condition.ts").StaleWait[]; }): { greenPrs: number; claimableRows: number; } {
  const staleReadyRows = stale.filter((s) => s.item.kind === "row" && s.item.labels.includes(READY_LABEL)).length;
  return {
    greenPrs: holdStands ? greenCountWithLapsedHoldsLifted(prs, required, holdStands) : shouldBeMerging(prs, required).length,
    claimableRows: partitionUnclaimed(readyRows, prFiles, { rowBranches, openRows }).offerable.length + staleReadyRows,
  };
}

/** #2996: THE GREEN PULL REQUESTS, counting a PR whose hold has stopped excusing as the mergeable PR it would be with the hold lifted. */
function greenCountWithLapsedHoldsLifted(prs: any[], required: string[] | null, holdStands: (pr: any) => boolean) {
  return shouldBeMerging(prs.map((pr) => (holdersOf(labelsOf(pr)).length > 0 && !holdStands(pr) ? withoutHold(pr) : pr)), required).length;
}
