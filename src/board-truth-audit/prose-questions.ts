/**
 * The comment questions of the board-truth audit: a handoff written as a sentence that no row or order followed, and a reading comment with no `Defect-row:` line. The comments are the org accounts' comments of the last day, outside their fenced blocks.
 */

import { ANSWER_PREFIX } from "../project/project-vocabulary.ts";
import { DAY_MS, HANDOFF_GRACE_MS, PROSE_QUESTIONS, type BoardFacts, type BoardRow, type Finding, type ProseEvidence, type RowComment } from "./board-truth-shapes.ts";
import { finding, ownerOf } from "./row-readings.ts";

/** The sessions a sentence can hand off to; a `goes to <word>` that is not one of these is a function or a file, not a handoff. */
const SESSION_NAME = "[`*]*(product-manager|orchestrator|ceo|(?:worker|reviewer|engineer)-\\d+)(?![\\w-])[`*]*";
const HANDOFF_PHRASES = [`goes to ${SESSION_NAME}`, `${SESSION_NAME}\\s+will file`, `${SESSION_NAME}\\s+to file`, `for ${SESSION_NAME}\\s+to\\b`, `I will ask ${SESSION_NAME}`,
  `Asked of ${SESSION_NAME}`].map((source) => new RegExp(source, "i"));

const READING_COMMENT = /\breading \d+ of \d+\b|^\W*ruling\b/im;
const DEFECT_ROW_LINE = /^[ \t]*\**Defect-row\**:[ \t]*(?:#\d+|none[ \t]+(?:--|—)[ \t]*\S)/im;
const ORG_ACCOUNT = /^a11ign-/;

/** A fenced block, closed or running to the end of the comment (markdown's own rule), so a comment that QUOTES a phrase is not one that hands off. */
const FENCED_BLOCK = /^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\1[^\n]*$|(?![\s\S]))/gm;

/**
 * @param text the comment's body
 * @returns the text outside its fenced blocks
 */
const outsideFences = (text: string): string => text.replace(FENCED_BLOCK, "");

export type JudgedComment = { row: BoardRow, comment: RowComment, author: string, at: number, text: string };

/**
 * @param given the judged comment and what it answers
 * @param given.judged the judged comment
 * @param given.question the question it answers
 * @param given.field the field to fix
 * @param given.detail what disagrees, in words
 */
const proseFinding = ({ judged, question, field, detail }: { judged: JudgedComment; question: string; field: string; detail: string; }): Finding => {
  const { row, comment, author } = judged;
  return finding(row, { question, field, detail: `${detail} (${author}, ${comment.createdAt}${comment.url ? `, ${comment.url}` : ""})`, route: authorSessionOf(comment.body ?? "", row) });
};

/**
 * The session a comment speaks for: its first words name it (`ceo, reading 2 of 2`), else the row's owner reads it.
 * @param body the comment's body
 * @param row the row the comment is on
 */
function authorSessionOf(body: string, row: BoardRow) {
  const named = /^\W*(product-manager|orchestrator|ceo|(?:worker|reviewer|engineer)-\d+)\b/i.exec(body);
  return named ? named[1].toLowerCase() : ownerOf(row);
}

/**
 * @param facts the board's facts
 */
function handoffsInProse(facts: BoardFacts): Finding[] {
  const evidence = facts.proseEvidence;
  if (!evidence) return [];
  return commentsToJudge(facts).flatMap((judged) => handoffsIn(judged.text).filter((handoff) => !followedUp(judged, handoff.session, evidence)).map((handoff) => proseFinding({
    judged, question: PROSE_QUESTIONS.HANDOFF, field: `a row filed, or \`${ANSWER_PREFIX}${handoff.session}\`, in the same turn`,
    detail: `a handoff written as a sentence, "${handoff.phrase}", and no row or order followed within 15 minutes`,
  })));
}

/**
 * A row the author filed THAT NAMES THE ROW THE COMMENT IS ON, or the `answer:<session>` label the author added, inside the grace after the comment. The account is shared by every session of a
 * lane (`a11ign-ai-leads` is `ceo` and its peers), so a row by the same author is not enough to count.
 * A row counts when its title or body cites `#<n>` of the row commented on; a filed row that does not is the author's to add the citation to.
 * @param judged the judged comment
 * @param judged.row the row the comment is on
 * @param judged.author the comment's author
 * @param judged.at when the comment was made, in epoch ms
 * @param session the session the comment hands off to
 * @param evidence what was filed and labelled in the day
 */
function followedUp({ row, author, at }: JudgedComment, session: string, evidence: ProseEvidence) {
  const within = (when: string) => {
    const elapsed = Date.parse(when) - at;
    return elapsed >= 0 && elapsed <= HANDOFF_GRACE_MS;
  };
  const cites = (text: string | undefined) => new RegExp(`#${row.number}(?!\\d)`).test(text ?? "");
  return evidence.rows.some((filed) => filed.author === author && within(filed.createdAt) && cites(filed.text))
    || evidence.labelEvents.some((e) => e.number === row.number && e.actor === author && e.label === `${ANSWER_PREFIX}${session}` && within(e.createdAt));
}

/**
 * @param text the comment's body, outside its fenced blocks
 * @returns one per session the comment hands off to, by the first phrase naming it
 */
export function handoffsIn(text: string): { phrase: string; session: string; }[] {
  const found = HANDOFF_PHRASES.flatMap((pattern) => {
    const match = pattern.exec(text);
    return match ? [{ phrase: match[0].trim(), session: match[1].toLowerCase() }] : [];
  });
  return found.filter((h, i) => found.findIndex((other) => other.session === h.session) === i);
}

/**
 * The comments by org accounts in the last day, old enough that the author has had the grace (a younger one is not judged yet). A row whose `state` is `CLOSED` is not judged: the day's comment read
 * is `state=all`, and a handoff sentence under a row that has closed was either done or is a follow-up its author must file, so the flag (and the `answer:<route>` order it becomes) reaches nobody who can act
 * on it. A row with NO `state` is judged as before.
 * @param facts the board's facts
 * @param facts.openRows the open rows
 * @param facts.now the clock, in epoch ms
 */
export function commentsToJudge({ openRows, now }: BoardFacts): JudgedComment[] {
  return openRows.filter((row) => row.state !== "CLOSED").flatMap((row) => (row.comments ?? []).flatMap((comment) => {
    const at = Date.parse(comment.createdAt ?? "");
    const author = comment.author?.login ?? "";
    const aged = Number.isFinite(at) && now - at >= HANDOFF_GRACE_MS && now - at <= DAY_MS;
    return aged && ORG_ACCOUNT.test(author) ? [{ row, comment, author, at, text: outsideFences(comment.body ?? "") }] : [];
  }));
}

/**
 * @param text the comment's body, outside its fenced blocks
 * @returns a reading comment carrying no `Defect-row:` line
 */
export const readingWithoutField = (text: string): boolean => READING_COMMENT.test(text) && !DEFECT_ROW_LINE.test(text);

/**
 * @param facts the board's facts
 */
function readingsWithoutField(facts: BoardFacts): Finding[] {
  if (facts.proseEvidence === undefined) return [];
  return commentsToJudge(facts).filter(({ text }) => readingWithoutField(text)).map((judged) => proseFinding({
    judged, question: PROSE_QUESTIONS.READING_FIELD, field: "`Defect-row: #N` or `Defect-row: none -- <reason>` line",
    detail: "a reading with no `Defect-row:` field, which the org cannot read as prose",
  }));
}

export const PROSE_READERS: [string, (facts: BoardFacts) => Finding[], (facts: BoardFacts) => boolean][] = [
  [PROSE_QUESTIONS.HANDOFF, handoffsInProse, (f) => f.proseEvidence !== null],
  [PROSE_QUESTIONS.READING_FIELD, readingsWithoutField, () => true],
];

/**
 * THE TWO COMMENT QUESTIONS ALONE, over the facts `readProseFacts` built: the day's table adds them to the tick's audit, because asking them of the tick's rows would run the other eight over rows made of comments.
 * @param facts the facts `readProseFacts` built
 */
export function proseAudit(facts: BoardFacts): { findings: Finding[]; unread: string[]; } {
  const findings = PROSE_READERS.flatMap(([, ask]) => ask(facts)).sort((a, b) => a.number - b.number || a.question.localeCompare(b.question));
  return { findings, unread: PROSE_READERS.filter(([, , read]) => !read(facts)).map(([question]) => question) };
}
