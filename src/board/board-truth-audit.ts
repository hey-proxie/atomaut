// @ts-check
/**
 * Each question is a pure function of rows the caller already read, so the rules are testable without a tracker; `readBoardFacts` is the only part that spends a call.
 * The file is a leaf, as `org-health.ts` (which imports it) is: relative imports of leaves only, never `close-rows-for-merged-pr.ts`, `row-claim.ts` or anything that reaches `wake.ts`.
 * The questions, the reads and the shapes live in `board-truth-audit/`; this file keeps the audit's order, its readers table, and the day's table.
 */

import { rowsBeingFiled } from "../claims/claim-labels.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import { rows } from "../plugins/rows.ts";
import { CHILD_QUESTIONS, DAY_MS, QUESTIONS, type BoardFacts, type Finding, type OtherTracker } from "../board-truth-audit/board-truth-shapes.ts";
import { epicsDone, outcomesClosedByNonBuild } from "../board-truth-audit/epic-outcome-questions.ts";
import { closersMerged, mergedClosers } from "../board-truth-audit/merged-pr-questions.ts";
import { noClaimants } from "../board-truth-audit/claim-questions.ts";
import { blockersRead, parkedBare, parkedWithoutConditions, waitsTrue } from "../board-truth-audit/wait-questions.ts";
import { duplicates } from "../board-truth-audit/duplicate-questions.ts";
import { roadmapMismatches, roadmapsRead, stateLabels } from "../board-truth-audit/row-field-questions.ts";
import { PROSE_READERS, proseAudit } from "../board-truth-audit/prose-questions.ts";
import { gh, readProseFacts } from "../board-truth-audit/board-facts-reading.ts";

export { CHILD_QUESTIONS, CLAIM_FRESH_MS, DUPLICATE_SIMILARITY, HANDOFF_GRACE_MS, MERGE_GRACE_MS, NO_CODE_LEFT_LABEL, PROSE_QUESTIONS, QUESTIONS } from "../board-truth-audit/board-truth-shapes.ts";
export type { BoardFacts, BoardRow, DeclaredTracker, EpicChildren, Finding, MergedPr, OtherTracker, ProseEvidence, RoadmapItem, RoadmapNode, RowComment, RowRoadmaps } from "../board-truth-audit/board-truth-shapes.ts";
export type { JudgedComment } from "../board-truth-audit/prose-questions.ts";
export { closedRefsOf, closesOf, rulingUrlsOf } from "../board-truth-audit/row-readings.ts";
export { namesDifferentRepos, similarity, wordsOf } from "../board-truth-audit/duplicate-questions.ts";
export { readBoardFacts, readProseFacts } from "../board-truth-audit/board-facts-reading.ts";
export { proseAudit } from "../board-truth-audit/prose-questions.ts";

/** The child question, asked only when the children were asked for (`epicChildren` not `undefined`, see `askAll`); its read is `null` when they could not be read. */
const CHILD_READERS: [string, (f: BoardFacts) => Finding[], (f: BoardFacts) => boolean][] = [
  [CHILD_QUESTIONS.OUTCOME_CLOSED, outcomesClosedByNonBuild, (f) => f.epicChildren !== null],
];

/** The questions and the fact each needs that may be unread, `null`. */
const READERS: [string, (f: BoardFacts) => Finding[], (f: BoardFacts) => boolean][] = [
  [QUESTIONS.EPIC_DONE, epicsDone, () => true],
  [QUESTIONS.CLOSER_MERGED, closersMerged, (f) => f.mergedPrs !== null],
  [QUESTIONS.NO_CLAIMANT, noClaimants, (f) => f.liveSessions !== null],
  [QUESTIONS.WAIT_TRUE, waitsTrue, (f) => f.waitFacts !== null],
  [QUESTIONS.STATE_LABEL, stateLabels, () => true],
  [QUESTIONS.DUPLICATE, duplicates, (f) => f.closedRows !== null],
  [QUESTIONS.PARKED_BARE, parkedWithoutConditions, (f) => parkedBare(f).every(blockersRead)],
  [QUESTIONS.ROADMAP, roadmapMismatches, roadmapsRead],
  ...PROSE_READERS,
];

/**
 * ASK ALL EIGHT QUESTIONS. A question whose fact was not read still answers what it can from the rest (a `Not-before` date needs no fact) and is named in `unread`, so the table never states health it did not read.
 * @param facts the board's facts
 * `filing` is how many rows were EXCUSED from the state-label question because they are being filed, so the table can say it rather than read them as agreeing.
 * EVERY KEYED TRACKER IS ASKED THE SAME QUESTIONS (`facts.others`), its findings tagged with its key. `notAsked` is what a keyed tracker is not asked on purpose: the wait facts are the gate's, read for the
 * first tracker's rows only, so that question is said NOT ASKED rather than listed unread (which would stop the day's table ever being posted).
 * `merging` is how many open rows were EXCUSED from `closing-pr-merged` because their PR merged inside `MERGE_GRACE_MS`, counted for the same reason.
 * @returns `notAsked` is absent with one declared tracker, so its audit is the one it always was
 */
export function boardTruthAudit(facts: BoardFacts): { findings: Finding[]; unread: string[]; filing: number; merging: number; notAsked?: string[]; } {
  const own = askAll(facts);
  const others = (facts.others ?? []).map(askOther);
  const findings = [...own.findings, ...others.flatMap((o) => o.findings)];
  const unread = [...own.unread, ...others.flatMap((o) => o.unread)];
  const notAsked = others.flatMap((o) => o.notAsked);
  const total = (field: "filing" | "merging") => own[field] + others.reduce((sum, o) => sum + o[field], 0);
  return { findings, unread, filing: total("filing"), merging: total("merging"), ...(notAsked.length > 0 && { notAsked }) };
}

/**
 * @param facts the board's facts
 * @returns one tracker's own answers
 */
function askAll(facts: BoardFacts): { findings: Finding[]; unread: string[]; filing: number; merging: number; } {
  const readers = facts.epicChildren === undefined ? READERS : [...READERS, ...CHILD_READERS];
  const findings = readers.flatMap(([, ask]) => ask(facts)).sort((a, b) => a.number - b.number || a.question.localeCompare(b.question));
  const unread = readers.filter(([, , read]) => !read(facts)).map(([question]) => question === CHILD_QUESTIONS.OUTCOME_CLOSED && facts.epicChildrenWhy ? `${question} (${facts.epicChildrenWhy})` : question);
  return { findings, unread, filing: rowsBeingFiled(facts.openRows, facts).length,
    merging: mergedClosers(facts).merging.length };
}

/**
 * @param other one keyed tracker and its read
 * @param other.key the tracker's key
 * @param other.facts the tracker's facts, or `null` when its open rows were refused
 * @param other.why what the read said when it was refused
 */
function askOther({ key, facts, why }: OtherTracker): { findings: Finding[]; unread: string[]; filing: number; merging: number; notAsked: string[]; } {
  if (facts === null) return { findings: [], unread: [`${key}: the open rows (${why})`], filing: 0, merging: 0, notAsked: [] };
  const answered = askAll(facts);
  const notWaits = (question: string) => question !== QUESTIONS.WAIT_TRUE;
  return { findings: answered.findings.map((f) => ({ ...f, key })), unread: answered.unread.filter(notWaits).map((q) => `${key}: ${q}`), filing: answered.filing, merging: answered.merging,
    notAsked: answered.unread.filter((q) => !notWaits(q)).map((q) => `${key}: ${q}`) };
}

/**
 * A row's name in a table two trackers share: `agent-org#7` beside the first tracker's `#7`, because both trackers have a row 7.
 * @param f the finding
 */
const rowName = (f: Finding) => `${f.key ? `${f.key}#` : "#"}${f.number}`;

/**
 * The first line of a table, which is what a second tick looks for on #928.
 * @param day the edition day, `YYYY-MM-DD`
 */
const tableHeading = (day: string) => `### Board against reality, ${day}`;

/** The record the day's table is posted on. A row the org owns, not a pull request: it is `ceo`'s and the chairman's reading place. */
export const TABLE_ROW = "928";

/**
 * Comments on the record from the day before, so the look-back is one page whatever the row's length; the heading carries the exact day.
 * @param day the edition day, `YYYY-MM-DD`
 */
const lookBackFrom = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - DAY_MS).toISOString().replace(/\.\d+Z$/, "Z");

/**
 * ONE TABLE PER EDITION DAY ON #928, posted by the tick. A day is posted once: the record is asked first (a REST `since=` page, so a long row costs one call), and a
 * table whose heading is already there is not posted again, so a restart, a second host or a tick a minute later posts nothing. The ask is the whole state: nothing is
 * kept locally to disagree with the row.
 * ONLY A COMPLETE READING IS POSTED: the day's table cannot be replaced, and a table carrying `NOT READ` at 00:02 because one call was refused would stand for the day. The
 * unread audit is the org-health signal's to say (`unknown`), so it is not posted and the next tick reads again. A failed ask posts nothing for the same reason in the other
 * direction: it could not tell whether the table is there.
 * THE DAY'S TABLE ALSO CARRIES THE COMMENT QUESTIONS, read here and nowhere else (`readProseFacts`: a day's comments is one paginated read, not a tick's). They are read AFTER the ask
 * above finds the table absent, so a tick that posts nothing spends none of it, and an unreadable comment list is `"unread"` for the same reason a table carrying `NOT READ` is not posted.
 * @param given the day's audit and where it is posted
 * @param given.audit the audit to post, or `null` when none was made
 * @param given.day the edition day, `YYYY-MM-DD`
 * @param given.repo the tracker's `owner/name`
 * @param given.run the function that runs `gh`
 * @param given.now the clock, in epoch ms
 * @param given.readProse the reader of the day's comments
 * @returns what was done; a failed ask or post THROWS, and the caller says so
 */
export function postDaysTable({ audit, day, repo, run = gh, now = Date.now(), readProse = readProseFacts }: { audit: { findings: Finding[]; unread: string[]; } | null; day: string; repo: string; run?: (args: string[]) => string; now?: number; readProse?: typeof readProseFacts; }): "posted" | "already-posted" | "unread" | "no-audit" {
  if (audit === null) return "no-audit";
  if (audit.unread.length > 0) return "unread";
  if (tableIsPosted({ repo, day, run })) return "already-posted";
  const prose = readProse({ repo, run, now });
  if (prose === null) return "unread";
  const comments = proseAudit(prose);
  if (comments.unread.length > 0) return "unread";
  const whole = { ...audit, findings: [...audit.findings, ...comments.findings] };
  rows().commentOnIssue({ repo, issue: TABLE_ROW, run, body: `${boardTruthTable(whole, day)}\n\n_Read by the work-gate tick, once per edition day (${homeProjectDeclaration().tracker[0].repo}#4045)._` });
  return "posted";
}

function tableIsPosted({ repo, day, run }: { repo: string; day: string; run: (args: string[]) => string; }): boolean {
  return rows().headedCommentIdsText({ repo, row: TABLE_ROW, since: lookBackFrom(day), heading: tableHeading(day), run }).trim() !== "";
}

/**
 * THE DAY'S TABLE: the count first, then one line per finding with the field to fix and who reads it. `0 disagree` is stated when it is true.
 * A row EXCUSED as being filed is named `N filing, not judged` beside the count: it is neither a disagreement nor an agreement. So is one EXCUSED as merging,
 * `N merging, not judged`, and with both at 0 the line is the one it always was.
 * @param audit the audit to print
 * @param audit.findings the findings, one per disagreement
 * @param audit.unread the questions that were not read
 * @param audit.filing the rows excused as being filed
 * @param audit.merging the rows excused as merging
 * @param audit.notAsked the keyed-tracker questions that are not asked
 * @param day the edition day, `YYYY-MM-DD`
 */
export function boardTruthTable({ findings, unread, filing = 0, merging = 0, notAsked = [] }: { findings: Finding[]; unread: string[]; filing?: number; merging?: number; notAsked?: string[]; }, day: string): string {
  const filingNote = (filing === 0 ? "" : `, ${filing} filing, not judged`) + (merging === 0 ? "" : `, ${merging} merging, not judged`);
  const unreadNote = unread.length === 0 ? "" : ` -- NOT READ, so not counted as agreeing: ${unread.join(", ")}`;
  const notAskedNote = notAsked.length === 0 ? "" : ` -- NOT ASKED: ${notAsked.join(", ")}`;
  const head = [tableHeading(day), "", `**${findings.length} disagree**${filingNote}${unreadNote}${notAskedNote}`];
  if (findings.length === 0) return head.join("\n");
  const rows = findings.map((f) => `| ${rowName(f)} | ${f.question} | ${f.field} | ${f.detail} | ${f.route} |`);
  return [...head, "", "| row | question | field to fix | what disagrees | to |", "|---|---|---|---|---|", ...rows].join("\n");
}
