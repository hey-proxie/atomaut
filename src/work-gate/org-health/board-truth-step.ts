/**
 * The board-truth step of the org-health tick: the audit of the board against reality, the day's table post, and the labels that answer each prose finding's row.
 */
import { defaultRun, repoNow } from "../reads/read-memo-and-exit.ts";
import { CLAIM_LABEL } from "../../claims/claim-labels.ts";
import { readAgents } from "../../agents/herdr-agents.ts";
import { answerLabelRefusal } from "../../ownership/answer-label-guard.ts";
import { boardTruthAudit, readBoardFacts, postDaysTable, proseAudit, readProseFacts } from "../../board/board-truth-audit.ts";
import { editionDay } from "../../board/board-discussion.ts";
import { ANSWER_PREFIX } from "../../project/project-vocabulary.ts";
import { rows } from "../../plugins/rows.ts";
import { attempt } from "../../lib/attempt.ts";

export type BoardTruthInput = { openRowsRead: any[], claimedComments?: any[] | null, waitFacts: import("../../holds/wait-condition.types.ts").WaitFacts | null, now: number };

/**
 * #4045: READ THE BOARD AGAINST REALITY AND POST THE DAY'S TABLE: the gate's `readBoardTruth`. The closed rows, the merged PRs and the herdr listing are read here (each a
 * refused read is `null`, unread); everything else is the tick's. THE POST IS BEST EFFORT AND NEVER STOPS THE TICK: a failure is said on stderr (the next tick asks again,
 * since the record is the state) and the audit is returned all the same, because the signal does not depend on the post.
 * @param input the board inputs the tick holds
 * @param input.openRowsRead the open rows the tick read
 * @param input.claimedComments the comments of the claimed rows
 * @param input.waitFacts the wait facts, `null` when unread
 * @param input.now the tick's clock, in epoch milliseconds
 * @param opts the repository, runner, listing, post and log, each defaulted
 * @param opts.repo the repository the board is in
 * @param opts.run runs a `gh` command
 * @param opts.agents reads the herdr listing
 * @param opts.post posts the day's table
 * @param opts.log writes a line for the caller
 */
export function boardTruthNow({ openRowsRead, claimedComments, waitFacts, now }: BoardTruthInput, { repo = repoNow(), run = defaultRun, agents = readAgents, post = postDaysTable, log = (line) => process.stderr.write(`${line}\n`) }: { repo?: string; run?: (args: string[]) => string; agents?: typeof readAgents; post?: typeof postDaysTable; log?: (line: string) => void; } = {}) {
  const audit = readBoardTruthAudit({ openRowsRead, claimedComments, waitFacts, now }, { repo, run, agents });
  postBoardTruth(audit, { now, repo, run, post, log });
  return audit;
}

/**
 * agent-org#1209 (read step): THE AUDIT OF THE BOARD AGAINST REALITY, with NO POST. The closed rows, the merged PRs and the herdr listing are read here, each a refused
 * read is `null`, unread. `postBoardTruth` is the step that posts what this returns; `boardTruthNow` is the two in order, as the gate has always called it.
 * @param input the board inputs the tick holds
 * @param input.openRowsRead the open rows the tick read
 * @param input.claimedComments the comments of the claimed rows
 * @param input.waitFacts the wait facts, `null` when unread
 * @param input.now the tick's clock, in epoch milliseconds
 * @param opts the repository, runner and listing, each defaulted
 * @param opts.repo the repository the board is in
 * @param opts.run runs a `gh` command
 * @param opts.agents reads the herdr listing
 */
export function readBoardTruthAudit({ openRowsRead, claimedComments, waitFacts, now }: BoardTruthInput, { repo = repoNow(), run = defaultRun, agents = readAgents }: { repo?: string; run?: (args: string[]) => string; agents?: typeof readAgents; } = {}) {
  const { openRows, commentsComplete } = boardRowsOf(openRowsRead, claimedComments);
  const read = readBoardFacts(repo, { run, agents, now, openRows, waitFacts });
  return boardTruthAudit(commentsComplete ? read : { ...read, liveSessions: null });
}

/**
 * agent-org#1225: the board truth step `boardTruthNow` always was, from the reads: the audit, then the post.
 * @param gh the board reads `readBoardGh` made
 * @param input the tick's board inputs
 * @param input.now the tick's clock, in epoch milliseconds
 * @param input.waitFacts the wait facts the lifts left, `null` when unread
 * @param opts the repository the board is in
 * @param opts.repo the repository, `repoNow()` by default
 */
export function boardTruthEffect(gh: ReturnType<typeof readBoardGh>, { now, waitFacts }: BoardTruthInput, { repo = repoNow() }: { repo?: string; } = {}) {
  const audit = boardTruthOf(gh, waitFacts);
  postBoardTruth(audit, { now, repo });
  return audit;
}

/**
 * agent-org#1209 (effect step): POST THE DAY'S TABLE for `audit`, and label the prose findings' rows (`readProseAndOrder`, inside `postDaysTable`). BEST EFFORT: a failure
 * is said on `log` and never reaches the tick, since the next tick asks again.
 * @param audit the audit to post
 * @param opts the clock and the seams for the post
 * @param opts.now the tick's clock, in epoch milliseconds
 * @param opts.repo the repository the board is in
 * @param opts.run runs a `gh` command
 * @param opts.post posts the day's table
 * @param opts.log writes a line when the post fails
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
 * @param opts the repository and the log
 * @param opts.repo the repository the labels go in
 * @param opts.log writes a line for each refused label
 */
function readProseAndOrder({ repo, log }: { repo: string; log: (line: string) => void; }): typeof readProseFacts {
  return (input) => {
    const prose = readProseFacts(input);
    if (prose === null) return null;
    labelOwedRows(prose, { repo, run: input.run, log });
    return prose;
  };
}

/**
 * agent-org#1225: THE AUDIT `readBoardTruthAudit` returns, from the reads `readBoardGh` made and the `waitFacts` the lifts left (the same two choices: no comments complete, no live sessions).
 * @param reads the board reads `readBoardGh` made
 * @param reads.commentsComplete whether every claimed row's comments were read
 * @param reads.facts the board facts `readBoardFacts` returned
 * @param waitFacts the wait facts the lifts left, `null` when unread
 */
export function boardTruthOf({ commentsComplete, facts }: ReturnType<typeof readBoardGh>, waitFacts: BoardTruthInput["waitFacts"]) {
  const read = { ...facts, waitFacts };
  return boardTruthAudit(commentsComplete ? read : { ...read, liveSessions: null });
}

/**
 * agent-org#1225: THE BOARD'S GH READS, ASKED AHEAD OF THE LIFTS. `readBoardFacts` makes the closed rows, the merged pull requests and the herdr listing; it only CARRIES
 * `waitFacts`, so that input (which waits on the lifts, an effect) is left out here and given to `boardTruthOf`. `agents` is the listing the caller already read, so the wave's rehearsal does not read herdr twice.
 * @param input the board's read inputs
 * @param input.openRowsRead the open rows the tick read
 * @param input.claimedComments the comments of the claimed rows
 * @param input.now the tick's clock, in epoch milliseconds
 * @param input.repo the repository the board is in
 * @param input.run runs a `gh` command
 * @param input.agents returns the herdr listing
 */
export function readBoardGh({ openRowsRead, claimedComments, now, repo, run, agents }: { openRowsRead: any[]; claimedComments?: any[] | null; now: number; repo: string; run: (args: string[]) => string; agents: () => ReturnType<typeof readAgents>; }) {
  const { openRows, commentsComplete } = boardRowsOf(openRowsRead, claimedComments);
  return { commentsComplete, facts: readBoardFacts(repo, { run, agents, now, openRows, waitFacts: null }) };
}

/**
 * #4045: THE OPEN ROWS AS THE AUDIT READS THEM: the tick's list has no `state` and no `comments`, and `claimedComments` (`readClaimedRowComments`) holds the comments of the
 * claimed rows only. `liveSessions` is read only when every claimed row has its comments: a claimed row without them would read as "no claim record", so a refused or
 * capped page would call a live claim dead.
 * @param openRowsRead the open rows the tick read
 * @param claimedComments the comments of the claimed rows, `null` or omitted when refused or not read
 */
export function boardRowsOf(openRowsRead: any[], claimedComments: any[] | null | undefined): { openRows: any[]; commentsComplete: boolean; } {
  const byNumber = new Map((claimedComments ?? []).map((r) => [r.number, r.comments]));
  const openRows = openRowsRead.map((row) => ({ ...row, state: "OPEN", comments: byNumber.get(row.number) ?? [] }));
  const claimed = openRows.filter((row) => row.labels.some((label: { name: string; }) => (label.name ?? label) === CLAIM_LABEL));
  return { openRows, commentsComplete: claimed.every((row) => byNumber.has(row.number)) };
}

/**
 * #4045: THE `boardTruth` FACT, from the rows the tick already read. OMITTED when the caller passes no open rows (it does not ask), `null` when the open-row read was
 * refused (unknown, never "nothing disagrees"), else the audit `read` makes.
 * @param input the tick's board inputs
 * @param input.openRowsRead the open rows the tick read, `undefined` when it does not ask
 * @param input.rest the rest of the board inputs
 * @param read makes the audit from the inputs
 */
export function boardTruthFact({ openRowsRead, ...rest }: Omit<BoardTruthInput, "openRowsRead"> & { openRowsRead: any[] | null | undefined; }, read: (input: BoardTruthInput) => ReturnType<typeof boardTruthAudit> | null | undefined): { boardTruth?: ReturnType<typeof boardTruthAudit> | null; } {
  if (openRowsRead === undefined) return {};
  const audit = openRowsRead === null ? null : read({ openRowsRead, ...rest });
  return audit === undefined ? {} : { boardTruth: audit };
}

function labelOwedRows(prose: NonNullable<ReturnType<typeof readProseFacts>>, { repo, run, log }: { repo: string; run: (args: string[]) => string; log: (line: string) => void; }): void {
  const audited = proseAudit(prose);
  const owed = new Map(audited.findings.map((f) => [`${f.number} ${f.route}`, f]));
  for (const { number, route } of owed.values()) labelOwedRow({ prose, number, route }, { repo, run, log });
}

function labelOwedRow({ prose, number, route }: { prose: NonNullable<ReturnType<typeof readProseFacts>>; number: number; route: string; }, { repo, run, log }: { repo: string; run: (args: string[]) => string; log: (line: string) => void; }): void {
  const facts = readLabelFacts({ run, repo, number });
  const refusal = facts === null ? "the row's state and newest comment could not be read" : answerLabelRefusal({ ...facts, session: route, labelledAt: labelledAtOf(prose, number, route) });
  if (refusal !== null) {
    log(`board-truth: ${ANSWER_PREFIX}${route} was not added to #${number}: ${refusal}`);
    return;
  }
  const added = attempt(() => rows().addLabelToRowByApi({ repo, number, label: `${ANSWER_PREFIX}${route}`, run }));
  if (!added.ok) log(`board-truth: ${ANSWER_PREFIX}${route} was not added to #${number} (${added.error instanceof Error ? added.error.message.split("\n")[0] : added.error})`);
}

/**
 * The times `answer:<session>` was added to the row, from the `labeled` events `readProseFacts` already read for every row holding a handoff.
 * @param prose the prose read, whose label events are kept
 * @param prose.proseEvidence the read's label events, `null` when it was not read
 * @param number the row's number
 * @param session the session the label names
 */
const labelledAtOf = (prose: { proseEvidence?: { labelEvents: { number: number; label: string; createdAt: string; }[]; } | null; }, number: number, session: string): string[] =>
  (prose.proseEvidence?.labelEvents ?? []).filter((e) => e.number === number && e.label === `${ANSWER_PREFIX}${session}`).map((e) => e.createdAt);

/**
 * #4679: WHAT THE GUARD NEEDS OF A ROW, read where the label is written. `readProseFacts` rows carry no state and only the org accounts' comments of the last day, so the row's own state and its
 * NEWEST comment (by anyone) are read here: two REST calls (the issue, then the comments page holding the last one), spending the core pool, for each row that is about to be labelled.
 * `null` is a row that could not be read, which is unknown and never "open with a question".
 * @param input the row to read and the runner
 * @param input.run runs a `gh` command
 * @param input.repo the row's repository
 * @param input.number the row's number
 */
function readLabelFacts({ run, repo, number }: { run: (args: string[]) => string; repo: string; number: number; }): { state: string; lastComment: { body: string; createdAt: string; } | null; } | null {
  try {
    return rows().rowStateAndNewestComment({ repo, number, run });
  } catch {
    return null;
  }
}
