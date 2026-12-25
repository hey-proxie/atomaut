/**
 * The reads the gate makes about the open rows beyond the lists themselves: the closed answers, the recently closed rows, the claimed rows' comments and the closing times they back off on.
 */
import { CLAIM_LABEL } from "../claims/claim-labels.ts";
import { labelsOf } from "./vocabulary.ts";
import { defaultRun, readWithFirstWaveTogether, runBatch } from "./reads/read-memo-and-exit.ts";
import { readClaimedRowComments } from "./reads.ts";
import { readRecentlyClosed, unclaimedClearings } from "./causes/rows-blocker-cleared.ts";
import { anyBlockerClearingCandidate } from "./tick/tick-decisions-and-flags.ts";
import { epicRowsOf } from "./causes/rows-epics.ts";
import { closedAnswerRows, endedAnswerSessionTest, endedSessionLabels, readClosedAnswerRows } from "./causes/rows-answers.ts";
import { closedClaimsWhenWorkerListed, readChairmanPriorityOfOffer } from "./tick.ts";
import { closedClaimLabelsWhenListed } from "./causes/rows-claims-closed.ts";
import { readAgents } from "../agents/herdr-agents.ts";
import type { RunCommand } from "../org-health/index.types.ts";
import type { OpenRowFollowUpsSeams, TrackerReadingsGiven } from "./row-follow-up-reads.types.ts";


/**
 * The reads about a scope's ROWS that are made per tick beyond the lists themselves. Run inside `inRepo` for the tracker repository.
 * #1085: `chairmanRows` is the tracker's own verified chairman rows, so a keyed scope offers its chairman's row first as `main` does (the labeller still decides).
 * @param given the open rows and the ready rows the reads are made from
 * @param given.allOpen the open rows of the tracker
 * @param given.rows the ready rows
 */
export function trackerReadings({ allOpen, rows }: TrackerReadingsGiven) {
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
function closingsWhenRowsCleared(openRows: any[], run: RunCommand = defaultRun) {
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
function claimedRowCommentsWhenHeld(openRows: any[], run: RunCommand = defaultRun): any[] | null {
  // eslint-disable-next-line unicorn/consistent-boolean-name -- src/packaging/work-gate/claimed-row-amended.test.ts reads this source line and requires the name held
  const held = openRows.some((r) => labelsOf(r).includes(CLAIM_LABEL));
  return held ? readClaimedRowComments(run) : null;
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
 * @param options the commands, the batch runner, herdr's listing and the ended sessions
 * @param options.run how commands run, `defaultRun` by default
 * @param options.batch the batch runner, `runBatch` for `gh` itself and none for a `run` handed in
 * @param options.listWorkspaces herdr's listing of live sessions, or none when a `run` is handed in
 * @param options.ended the labels of the sessions that have ended
 */
export function readOpenRowFollowUps(allOpen: any[], { run = defaultRun, batch = run === defaultRun ? runBatch : undefined,
  listWorkspaces = run === defaultRun ? readAgents : undefined, ended = endedSessionLabels }: OpenRowFollowUpsSeams = {}) {
  const agents = listWorkspaces === undefined ? [] : listWorkspaces();
  return readWithFirstWaveTogether((read) => ({
    claimedComments: claimedRowCommentsWhenHeld(allOpen, read),
    closedRows: readClosedAnswerRows(read, listWorkspaces === undefined ? null : () => endedAnswerSessionTest(agents, ended)),
    closings: closingsWhenRowsCleared(allOpen, read),
    closedClaims: closedClaimsWhenWorkerListed(agents, read),
    closedClaimLabels: closedClaimLabelsWhenListed(listWorkspaces === undefined ? null : agents, read),
    agents: listWorkspaces === undefined ? null : agents,
  }), { run, batch });
}
