import { waitingOn, todayIso, ANSWER_PREFIX, answersOwedBy, bareAnswerLabel } from "../../holds/waiting-condition.ts";
import { subjectMention, subjectRef } from "../../review/review-attribution.ts";
import { NEEDS_CHAIRMAN_LABEL as CHAIRMAN_LABEL, BLOCKED_LABEL } from "../../project/project-vocabulary.ts";
import { readUnlessRefused } from "../../ticket-port/rows-by-label.ts";
import { rows as codeHostRows } from "../../plugins/rows.ts";
import { conditionalFor, defaultRun, isGhRun, keptClosedAnswers, type ConditionalReads } from "../reads/read-memo-and-exit.ts";
import { MAX_ROW_ORDERS_PER_TICK, REFUSAL_REASON_CHARS, labelsOf, sessionOf } from "../vocabulary.ts";
import { withoutEndedAnswerSessions } from "../cause-parts/ended-session-labels.ts";
import { readRowTimeline } from "../cause-parts/answer-given-orders.ts";
import type { GhRun } from "../index.types.ts";
import type {
  BareAnswerOrderInput, ClosedRowsCarryingOptions, ClosedRowsRead, ClosedRowsRefusal, GhFailureFields, GoneTestSource, RowsOwingAnswersInput,
} from "../rows-answers.types.ts";
export { endedAnswerSessionTest, endedSessionLabels, liveWorkspaceLabels, withoutEndedAnswerSessions } from "../cause-parts/ended-session-labels.ts";
export { answerGivenOrders, answerGivenOrdersOrNone, readRowTimeline } from "../cause-parts/answer-given-orders.ts";

/**
 * Why a `gh` call threw, in one line: `gh`'s own first line of stderr when it was captured (`err.stderr`, or the lines after the first of
 * a batched call's message), else the error's first line. An `execFileSync` failure's first line is `Command failed: gh <args>`, which
 * the verb already says and which a long `--search` fills the cut with, so that line is the last choice and not the first.
 * @param error the thrown value of the failed `gh` call
 */
const reasonOf = (error: unknown): string => {
  const failure = error as GhFailureFields | null;
  // eslint-disable-next-line unicorn/prefer-default-parameters -- a captured stderr that is null must read as empty text, and a default parameter only covers undefined.
  const lines = [failure?.stderr, failure?.message ?? error].flatMap((text) => String(text ?? "").split("\n")).map((line) => line.trim()).filter(Boolean);
  return (lines.find((line) => !line.startsWith("Command failed:")) ?? lines[0] ?? "no message").slice(0, REFUSAL_REASON_CHARS);
};

/** `readClosedAnswerRows`'s last refusal as a line (`issue list: boom`: the `gh` call, then why), `null` when the last read answered. Written by that read, read by `closedAnswerRows`. */
const closedRowsRefusal: ClosedRowsRefusal = { line: null };

/**
 * #2202: THE CLOSED ROWS THAT STILL OWE AN ANSWER -- the half of `answer-owed` that `readOpenRows` cannot see.
 *
 * `answer:<session>` is the org's only machine-readable "a named session still owes an answer here", and
 * `readOpenRows` is `--state open`, so a merge that closed the row ended the wake and nothing said it had
 * stopped. Measured 2026-09-22: #1936, #1970 and #2034, each labelled 5m23s to 14m45s before the merge that
 * closed it, none of the three questions ever answered. The close path now KEEPS the label
 * (`labelsToStrip`) and says so; this is what keeps acting on it.
 *
 * #2641: A MERGE CLOSES TWO THINGS, and this read chased only one. `trunkRedOrders` names the MERGED PULL REQUEST that
 * turned `main` red as its subject, `stuckRowOf` turns that into a number and `escalateStuck` labels it `answer:ceo`; a
 * pull request that is no longer open is no `gh issue list` row and no `readPrs` row, so that label was set and read by
 * nothing. `gh pr list --state all` is asked with `-is:open` -- merged AND closed-unmerged, the open ones being
 * `readPrs`'s -- so the same label names cost ONE more call and not a second `label list`. It asks for `isDraft`
 * because that field is how `isPullRequest` knows the row came from a pull request, and so how `answerOrders` says
 * "pull request" and not "row" to the session it wakes.
 *
 * THREE CALLS, AND EVERY ONE IS EXACT. `gh` matches one whole label name, and this is a PREFIX over one name per
 * session, so the repo's own `answer:` labels are listed first and the closed rows and pull requests carrying any of
 * them are asked for by name (`label:"a","b"` is GitHub's OR). A window over the newest closed rows or merged pull
 * requests would be one call, but a question older than the window would fall out of it -- the silent-void defect
 * again, one level down -- so this pays the calls to have no such edge. `-is:open` keeps the PR read's 100 for the
 * population it is FOR: an open pull request carrying the label would otherwise spend the window.
 *
 * ALL OR NOTHING: a refusal of either read is `null` for the whole, so `closedAnswerRows` says it once rather than
 * ordering the half that answered and staying silent about the half that did not.
 *
 *
 * THE REASON IS KEPT BESIDE THE `null`, NOT IN IT (a11ign/agent-org#483): the return stays `null` so no caller changes, and
 * `closedRowsRefusal` says which call failed and its first line, for `closedAnswerRows` to print when the answer is used.
 * A repository with no `answer:` label prints zero bytes from `gh label list`, so empty output is an empty answer, while text that does not parse is a refusal.
 * A limit the by-label reads already met (#5050) is not answered by asking the label list. An ended session's label is not asked for, since the label list
 * never shrinks and each label costs GraphQL points on every tick (agent-org#1636). The closed rows are kept for `KEPT_ANSWERS_MAX_AGE_MS` while the labels
 * asked for stay the same, and a refusal is never kept.
 *
 * @param run how `gh` is run, `defaultRun` by default
 * @param goneTest the ended-session test from the live gate (`endedAnswerSessionTest`), `null` to ask for every label; a test passes `null`, because its `run` stands for `gh` alone and must not read herdr
 * @param conditional the conditional-read memo the closed rows are kept in, made for `gh` only
 * @returns `null` when refused, never `[]` -- "could not ask" is not "nobody owes anything"
 */
export function readClosedAnswerRows(run: GhRun = defaultRun, goneTest: GoneTestSource | null = null,
  conditional: ConditionalReads | null = isGhRun(run) ? conditionalFor(undefined) : null): any[] | null {
  let verb = "";
  const reading: ClosedRowsRead = { run, goneTest, conditional, setVerb: (next: string) => (verb = next) };
  try {
    return readClosedRowsWith(reading);
  } catch (error) {
    return refusedClosedRows(verb, reasonOf(error));
  }
}

function readClosedRowsWith(reading: ClosedRowsRead): any[] | null {
  closedRowsRefusal.line = null;
  const names = readAnswerLabelNames(reading);
  if (names === null) return refusedClosedRows("label list", "answered something that is not a list");
  if (names.length === 0) return [];
  const asked = namesOfLiveSessions(names, reading.goneTest);
  if (asked.length === 0) return [];
  const merged = keptClosedAnswers(asked.join(","), () => closedRowsAskedFor(asked, reading), reading.conditional);
  if (merged === null) return null;
  return withAnswerLabel(merged);
}

function readAnswerLabelNames(reading: ClosedRowsRead): string[] | null {
  return readUnlessRefused({
    what: "the answer: label names",
    run: reading.run,
    read: () => {
      reading.setVerb("label list");
      return codeHostRows().labelNamesWithPrefix({ prefix: ANSWER_PREFIX, run: reading.run });
    },
  });
}

function namesOfLiveSessions(names: string[], goneTest: GoneTestSource | null): string[] {
  const isGone = goneTest === null ? null : goneTest();
  return isGone === null ? names : names.filter((name) => !isGone(name.slice(ANSWER_PREFIX.length)));
}

function closedRowsAskedFor(asked: string[], reading: ClosedRowsRead): any[] | null {
  reading.setVerb("issue list");
  const closedIssues = closedRowsCarrying(asked, { kind: "issues", run: reading.run });
  reading.setVerb("pr list");
  const closedPrs = closedRowsCarrying(asked, { kind: "pullRequests", run: reading.run });
  if (closedIssues === null || closedPrs === null) {
    refusedClosedRows(closedIssues === null ? "issue list" : "pr list", "answered something that is not a list");
    return null;
  }
  return [...closedIssues, ...closedPrs];
}

/**
 * #5050: THE CLOSED ISSUES (or the closed and merged pull requests) CARRYING ANY OF THE ANSWER LABELS, as ONE aliased GraphQL read -- `repository { a0: issues(labels:["answer:x"],
 * states:CLOSED) ... }`, a connection, where `issue list --search 'label:"answer:x","answer:y"'` was a SEARCH. A search's `label:a,b` is OR and a connection's `labels:[a,b]` is AND,
 * hence one alias per label and a row carrying two of them read twice and kept once.
 *
 * @param names the answer labels to look for, one alias each
 * @param options what to read and how `gh` is run
 * @param options.kind `issues` for closed issues, `pullRequests` for closed and merged pull requests
 * @param options.run how `gh` is run
 * @returns the rows in the shape `gh` gave (`labels` an array); `null` when the answer is not whole (`errors` beside `data` is refused too, as for the reads beside it); a throw
 * is the caller's `catch`, which names the refused call
 */
function closedRowsCarrying(names: string[], { kind, run }: ClosedRowsCarryingOptions): any[] | null {
  return codeHostRows().closedRowsCarryingLabels({ names, kind, run });
}

/**
 * Records the reason and answers the `null` the read returns.
 * @param verb the read that was refused, such as `issue list`
 * @param reason the first line of what refused it
 */
function refusedClosedRows(verb: string, reason: string): null {
  closedRowsRefusal.line = `${verb}: ${reason}`;
  return null;
}

/**
 * #2202: `readClosedAnswerRows` with its refusal SAID. Every other reader here degrades to `[]` silently, and
 * that is the one shape this row exists to end for this question -- an answer owed that stopped waking a
 * session with nothing saying it had -- so a refused read is a line, not an empty list.
 * (#3566, slice 5) HANDED THE READ, NOT MAKING IT: the read is one of the follow-ups asked together (`readOpenRowFollowUps`), and the refusal is still
 * said here, where it was, when the answer is used.
 * @param rows what `readClosedAnswerRows` answered
 */
export function closedAnswerRows(rows: any[] | null): any[] {
  if (rows === null) {
    process.stderr.write("NOTE: could not read the closed rows that still owe an answer -- a question on a row "
      + "a merge already closed -- or a pull request no longer open -- is NOT being chased this tick (#2202, #2641)."
      + `${closedRowsRefusal.line === null ? "" : ` Refused at ${closedRowsRefusal.line}`}\n`);
    return [];
  }
  return withoutEndedAnswerSessions(rows);
}

/**
 * The rows that owe someone an answer.
 * @param rows the rows and pull requests to filter, `null` for none
 */
// eslint-disable-next-line unicorn/prefer-default-parameters -- the doc above says `null` for none, so a null must read as empty rows, and a default parameter only covers undefined.
export function withAnswerLabel(rows: any[]) {
  return (rows ?? []).filter((r) => labelsOf(r).some((n: string) => n.startsWith(ANSWER_PREFIX)));
}

/**
 * EVERY place an `answer:<session>` label can sit, as the one list `decide` takes (#2492). Three reads, one
 * input: the open rows, the open pull requests the gate already holds (`gh issue list` never returns a PR,
 * which is why a label on #2376 woke nobody), and the closed rows still owing (#2202). Kept as one named
 * function so a fourth place is one line here, and a test can call it rather than read `main`'s text. `closedRows`
 * is every subject that is no longer open: closed ISSUES (#2202) and merged or closed pull requests (#2641).
 * @param options the open rows, the open pull requests and the closed rows
 * @param options.openRows the open rows, as this tick read them
 * @param options.openPrs the open pull requests, as this tick read them
 * @param options.closedRows the closed rows and pull requests still owing an answer
 */
export function rowsOwingAnswers({ openRows, openPrs, closedRows }: RowsOwingAnswersInput) {
  return [...withAnswerLabel(openRows), ...withAnswerLabel(openPrs), ...closedRows];
}

/**
 * One order per `blocked` row that names nothing, keyed on the row (#1799).
 *
 * TO `product-manager`: the label is process, and `agent-practices.md` names them first reader for
 * "filing and amendments ... holds, lane labels".
 *
 * ONLY WHEN THE SHELF IS EMPTY, like `epic-unfiled`: a stale `blocked` label while claimable work exists
 * is untidy; with the queue empty it is the only thing between the org and a full shelf.
 *
 * INCIDENT BEHIND THE ORDER'S TEXT (moved out of it, #3444: the agent reading the order cannot use it):
 * until 2026-09-21 this prompt said a comment alone was fine. #1520 -- a measurement waiting for a run count to reach 20, which is neither
 * a row, a date nor a person -- was then correctly re-answered FOUR TIMES IN NINE HOURS (23:43, 01:44, 05:45, 08:21), each a full turn
 * reaching the identical conclusion, because nothing could record that the question had been answered.
 * On 2026-09-20 eleven rows carried the `blocked` label with the queue empty behind them, one (#1731) about code fixed the day before.
 * @param rows the open rows
 * @param readyRows the rows that are claimable now
 * @param today an ISO `YYYY-MM-DD`
 */
export function blockedReferentOrders(rows: any[], readyRows: any[], today: string = todayIso()) {
  if (readyRows.length > 0) return [];
  return blockedWithoutReferent(rows, today).slice(0, MAX_ROW_ORDERS_PER_TICK)
    .map((row: any) => ({
      session: "product-manager",
      cause: "blocked-unexaminable",
      subject: `row-${subjectRef(row.repoKey, row.number)}`,
      discriminator: subjectRef(row.repoKey, row.number),
      prompt: blockedOrderPrompt(row),
      causeKey: `product-manager/blocked-unexaminable/row-${subjectRef(row.repoKey, row.number)}`,
    }));
}

const BLOCKED_ORDER_BEFORE_NUMBER = "machine can check -- no `blockedBy` edge, no `Not-before:` line. NOTHING IN THIS ORG CAN SEE "
  + `IT: \`${BLOCKED_LABEL}\` is filtered out before any cause runs, so only a person re-reading the row can `
  + "ever lift it.\n"
  + "Read it and do ONE of three things: record the real blocker as data "
  + "(`gh issue edit ";

const BLOCKED_ORDER_AFTER_NUMBER = " --add-blocked-by <n>`, or a `Not-before: YYYY-MM-DD` "
  + `line in the body); or REMOVE the \`${BLOCKED_LABEL}\` label if the condition has already become true; `
  + "or, if the wait is real and neither of those two can express it, say on the row IN ONE LINE "
  + "what would clear it and who would notice, AND ADD A `Not-before:` FOR WHEN IT SHOULD NEXT BE "
  + "RE-CHECKED -- a week out is usually right.\n"
  + "THE `Not-before:` IS NOT OPTIONAL ON THAT LAST OPTION: nothing can record that the question "
  + "was answered, so an explanation with no horizon is not a terminal state; it is a loop the org "
  + "has been instructed to run.\n"
  + "A HORIZON IS ALSO THE HONEST ANSWER TO ROT. An unexaminable wait is exactly the kind that "
  + "quietly becomes true -- so it should go quiet for a while and then be asked ONCE more, not go "
  + "quiet forever and not be asked every two hours. Pick the date by when you would want to know "
  + "if nothing had changed.\n"
  + "THE CONDITION HAS OFTEN ALREADY CLEARED: check that first.";

function blockedOrderPrompt(row: any): string {
  return `${subjectMention(row)}${row.title ? ` (${row.title})` : ""} is labelled \`${BLOCKED_LABEL}\` and names NOTHING a `
    + BLOCKED_ORDER_BEFORE_NUMBER + `${row.number}` + BLOCKED_ORDER_AFTER_NUMBER;
}

/**
 * `blocked` ROWS THAT NAME NOTHING A MACHINE CAN CHECK -- the root cause, not the pile.
 *
 * THE THREE WHYS, run 2026-09-20 when the chairman asked why nobody was working:
 *
 *   1. The engineer pool had ZERO claimable rows -- 1 of 38 was free and it was lane-owned.
 *   2. The whole remaining supply was ELEVEN rows labelled `blocked`, untouched since 19 Sep.
 *   3. Nothing re-examines them: `blocked` is in `NOT_STARTABLE` and filtered out AT READ TIME, so no
 *      cause can see one; and the nightly prose check caught 1 of the 11 (#72, whose body happens to
 *      say "Blocked on npmjs"). TEN WERE INVISIBLE TO EVERY CHECK IN THE SYSTEM.
 *
 * AND THE FOURTH WHY, which is where the fix belongs: #1780 added `blockedBy` and `Not-before:` as
 * PREFERRED alternatives and left `blocked` legal, unexaminable and unmigrated. So the pile both
 * persisted AND regenerated. A cause that drained today's eleven would fix the symptom; this one fires
 * on the PROPERTY -- a `blocked` label naming nothing -- so it also catches every new one.
 *
 * `blocked` IS NOT BANNED, and should not be: a wait neither mechanism can express is real (#1520 waits
 * on a hosted-runner behaviour, not a row or a date). What is refused is a `blocked` that says nothing
 * at all, because a claim nobody can evaluate is one only a human re-reading the row can ever lift --
 * which is exactly how these eleven got to be a day stale with the queue empty behind them.
 *
 * A `needs:chairman` label names a person, so the row is a referent and is left out: clearing it is a chairman's act, which no comment can do.
 * Without that exclusion the cause fired again and again on such a row, since nothing in the org could clear the wait.
 *
 * @param rows the rows to read
 * @param today an ISO `YYYY-MM-DD`
 */
export function blockedWithoutReferent(rows: any[] = [], today: string = todayIso()) {
  return rows.filter((row) => labelsOf(row).includes(BLOCKED_LABEL)
    && waitingOn(row, today) === null
    && !labelsOf(row).includes(CHAIRMAN_LABEL));
}

/**
 * One order PER ROW that owes an answer, keyed on the row.
 *
 * PER ROW FOR #1799's REASON, applied before it could bite: each row carries a DIFFERENT question, so a
 * count-keyed order would re-ask about every outstanding question each time any one of them was
 * answered. It also makes the prompt name ONE question rather than hand over a list.
 *
 * This cause had never fired when it was re-keyed -- zero ledger entries -- so unlike
 * `lane-backlog-unpromoted` there is no measured waste here, only the identical shape.
 *
 * NOT A JUDGMENT CAUSE, and the only one of the four that is not. The others ask "what should happen
 * next", a standing question deserving the 2h TTL. This names a question SOMEONE ELSE IS BLOCKED ON, so
 * it takes the 20-minute wake cadence -- 6.5 hours is what the absence of any cadence already cost.
 * It is declared `GROUPS.ACTION` in `cause-declaration.ts` (#3652): until then it was a judgment cause and
 * this paragraph was untrue of the code, so a delivery held the key for two hours even after the label was
 * removed and re-applied. The key carries no label time, so a re-applied label inside twenty minutes of a
 * delivery waits out the rest of that window, and a label left standing trips `MAX_DELIVERIES` in about two hours.
 *
 * A PULL REQUEST IS ONE OF THE `rows` (#2492). `gh issue list` does not return pull requests, so a label
 * set on a PR was read by nothing (#2376 carried `answer:worker-tooling` and `answer:ceo` and the wake
 * ledger held no `answer-owed` entry for it). `main` now hands this `readPrs`'s open PRs beside the rows.
 * GitHub numbers issues and pull requests in ONE namespace, so `row-<n>` still names exactly one thing and
 * the key needs no second spelling; only the WORDS change, so the reader looks where the question is.
 *
 * INCIDENT BEHIND THE ORDER'S TEXT (moved out of it, #3444: the agent reading the order cannot use it):
 * on 2026-09-20 a question sat unread for 6.5 hours while the session that asked it re-posted five times.
 */
export function answerOrders(rows: any[]) {
  const orders = [];
  for (const [session, owed] of answersOwed(rows)) {
    for (const row of owed.slice(0, MAX_ROW_ORDERS_PER_TICK)) orders.push(answerOwedOrder(session, row));
  }
  return orders;
}

function answerOwedOrder(session: string, row: any) {
  const subject = isPullRequest(row) ? "pull request" : "row";
  return {
    session,
    cause: "answer-owed",
    subject: `row-${subjectRef(row.repoKey, row.number)}`,
    discriminator: subjectRef(row.repoKey, row.number),
    prompt: answerOwedPrompt(row, session, subject),
    causeKey: `${session}/answer-owed/row-${subjectRef(row.repoKey, row.number)}`,
  };
}

function answerOwedPrompt(row: any, session: string, subject: string): string {
  return `${subjectMention(row)} ${isPullRequest(row) ? "IS A PULL REQUEST " : "IS "}WAITING ON AN ANSWER FROM YOU. `
    + `Another session asked you something there and cannot move until you reply -- read that ${subject}'s `
    + "most recent comments for the question.\n"
    + closedNote(row, subject)
    + `ANSWER ON THE ${subject.toUpperCase()}, then remove its \`${ANSWER_PREFIX}${session}\` label: taking the label `
    + "off IS the act of answering, and it is the only thing that stops this being asked again.\n"
    + "\"I cannot answer this\" is an answer -- say so, say who can, and re-label it to them. "
    + "What is not an answer is silence: nothing in this org reads comments, so the asker cannot move.";
}

/**
 * The sentence that says the subject is no longer open, or "" when it is. A MERGED pull request is its own case (#2641):
 * `state` is `MERGED`, not `CLOSED`, and "a merge closed it" would be the wrong verb for one that was never closed.
 * @param row the row or pull request whose state decides the note
 *  @param subject `"row"` or `"pull request"`
 */
function closedNote(row: any, subject: string) {
  if (row.state === "MERGED") {
    return `THE ${subject.toUpperCase()} IS MERGED: it merged while your answer was still owed, and merging did not answer `
      + "it (#2641). A merged pull request still takes a comment, so answer there.\n";
  }
  if (row.state !== "CLOSED") return "";
  return `THE ${subject.toUpperCase()} IS CLOSED: ${subject === "row" ? "a merge closed it" : "it was closed"} while your answer `
    + `was still owed, and closing did not answer it (#2202). A closed ${subject} takes a comment, so answer there.\n`;
}

/**
 * Whether `row` is a pull request as `readPrs` returns one. `gh issue list` never returns `isDraft` or
 * `headRefOid` and `gh pr list --json` always does, so the shape says which list it came from without a
 * tag every caller would have to remember to set. A PR from `readPrs` carries no `state` either -- it reads
 * as open, which is what `--state open` made it.
 */
function isPullRequest(row: any) {
  return typeof row?.isDraft === "boolean" || typeof row?.headRefOid === "string";
}

/**
 * PURE. Who owes an answer on which rows -- `{ session: rows }`, oldest row first within each session.
 * A bare `answer:` label names no session, so it is skipped: an empty name would reach `wake` as an order with nowhere to go.
 *
 * @param rows the rows and pull requests, read for their `answer:` labels
 */
export function answersOwed(rows: any[] = []): Map<string, any[]> {
  const owed: Map<string, any[]> = new Map();
  for (const row of rows) {
    for (const session of sessionsNamedBy(row)) owed.set(session, [...(owed.get(session) ?? []), row]);
  }
  return owed;
}

/**
 * The sessions an `answer:` label on a row names, in label order, without the empty names.
 * @param row the row whose labels are read
 */
function sessionsNamedBy(row: any): string[] {
  return labelsOf(row)
    .filter((name) => name.startsWith(ANSWER_PREFIX))
    .map((name) => name.slice(ANSWER_PREFIX.length).trim())
    .filter((session) => session !== "");
}

export const bareAnswerOrdersOrNone = (orders: ReturnType<typeof bareAnswerLabelOrders> = []) => orders;

/**
 * `answerOrders`'s natural neighbour (#2711): that one wakes the NAMED session to answer; this wakes the
 * LABELLING session, because the addressee has no way to tell a real question from a label applied out of
 * habit or by mistake, and the label alone cannot say which. Live evidence: `worker-2632` added
 * `answer:ceo` to its own PR #2649 twice with no comment either time, and `ceo` cleared it twice with
 * nothing to answer.
 *
 * THE ROW'S OWN `session:` LABEL IS THE LABELLING SESSION, not the timeline's `actor.login`. Every org
 * session shares one of a handful of GitHub accounts (`.claude/rules/gh-api-budget.md`), so the timeline
 * can say which ACCOUNT wrote the label and never which SESSION -- but every observed case is the row's
 * own holder setting `answer:` on the row they are stopped on, which `sessionOf` already names. A row with
 * no holder has no session this cause can wake, so it is skipped rather than guessed at.
 *
 * @param rowsOwingAnswers `withAnswerLabel`'s output -- open rows and open pull requests together
 *
 * @param run the `gh` runner the row's timeline is read through
 * @param [nowMs] the gate's clock, for the label's grace window (`ANSWER_LABEL_GRACE_MS`)
 */
export function bareAnswerLabelOrders(rowsOwingAnswers: any[] = [], run: GhRun = defaultRun, nowMs: number = Date.now()) {
  const orders = [];
  for (const row of rowsOwingAnswers) {
    orders.push(...bareAnswerLabelOrdersForRow(row, run, nowMs));
    if (orders.length >= MAX_ROW_ORDERS_PER_TICK) return orders.slice(0, MAX_ROW_ORDERS_PER_TICK);
  }
  return orders;
}

/**
 * Every unexplained `answer:` label on ONE row/PR, turned into orders. PAID ONLY BY A ROW THAT ALREADY
 * CARRIES THE LABEL AT ALL: the timeline read happens after both cheap checks below have already refused.
 * @param row the row or pull request carrying the labels
 * @param run how `gh` is run, for the row's timeline
 * @param nowMs the gate's clock, in milliseconds
 */
function bareAnswerLabelOrdersForRow(row: any, run: GhRun, nowMs: number) {
  const holder = sessionOf(row);
  const owedSessions = answersOwedBy(row);
  if (!holder || owedSessions.length === 0) return [];
  const timeline = readRowTimeline(Number(row.number), run);
  const orders = [];
  for (const owed of owedSessions) {
    const bare = bareAnswerLabel(timeline, owed, nowMs);
    if (bare) orders.push(bareAnswerLabelOrder({ row, holder, owed, labelledAt: bare.labelledAt }));
  }
  return orders;
}

/**
 * One order: wake `holder` because `owed`'s `answer:` label has nothing said on `row` since `labelledAt`.
 */
function bareAnswerLabelOrder({ row, holder, owed, labelledAt }: BareAnswerOrderInput) {
  return {
    session: holder,
    cause: "answer-label-unexplained",
    subject: `row-${subjectRef(row.repoKey, row.number)}`,
    discriminator: `${owed}/${labelledAt}`,
    prompt: bareAnswerPrompt(row, owed, labelledAt),
    causeKey: `${holder}/answer-label-unexplained/row-${subjectRef(row.repoKey, row.number)}/${owed}/${labelledAt}`,
  };
}

function bareAnswerPrompt(row: any, owed: string, labelledAt: string): string {
  const subject = isPullRequest(row) ? "pull request" : "row";
  return `${subjectMention(row)} carries \`${ANSWER_PREFIX}${owed}\`, applied at ${labelledAt}, with `
    + `NOTHING posted on this ${subject} since -- so ${owed} cannot tell a real question from a label `
    + "applied out of habit or by mistake (#2711).\n"
    + `POST THE QUESTION ${owed} is meant to answer, or remove the label if it no longer applies -- `
    + "leaving it as it is asks the addressee to clear a label that means nothing.";
}
