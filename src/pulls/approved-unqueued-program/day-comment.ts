/**
 * The day's comment: its key line, its text and how it is written on the row.
 */

import { UNQUEUED_MINUTES } from "../../org-health/org-health.ts";
import { editComment, postRowComment } from "../../ticket-port/approved-unqueued-reads.ts";
import type { ParsedKey, PostResult, PullRef, Reading, RepositoryP90, Unqueued, WriteRowCommentInput } from "../approved-unqueued.types.ts";
import { MERGED_WINDOW, P90_TARGET_MINUTES } from "./approval-to-queue.ts";

/** The row the daily reading is posted on, in the home tracker, which the DORA block is posted on too. */
export const READING_ROW = 928;

/** The day's comment is found by this key in its first line, so a re-run edits it and never duplicates it. */
export const MARKER = "<!-- approved-unqueued: ";

/** A budget refusal INSIDE a day's text (#1674). It sits in a table cell of the comment, so it is the same words unanchored. */
const BUDGET_IN_TEXT = /gate-budget: refused /;

export const isBudgetRefusedIn = (text: string): boolean => BUDGET_IN_TEXT.test(text);

/**
 * The day's count as the first line carries it: a number, or `unread` for a day with nothing listed that could not be fully read.
 * @param reading the day's reading
 */
export const countOf = (reading: Reading): number | "unread" => (reading.listed.length === 0 && reading.unread.length > 0 ? "unread" : reading.listed.length);

const minutesText = (minutes: number): string => (minutes < 10 ? minutes.toFixed(1) : String(Math.round(minutes)));

const cell = (text: string): string => text.replaceAll("|", String.raw`\|`).replaceAll("\n", " ");

const link = (row: PullRef): string => `${row.repo}#${row.number}`;

/**
 * `{ day, count }` of a comment body's first line, or `null` when it is not one of these. `count` is `null` for `unread`.
 * @param body the comment's text, whose first line is the key
 */
export function parseKey(body: string): ParsedKey | null {
  const match = /^<!-- approved-unqueued: (\d{4}-\d{2}-\d{2}) count=(\d+|unread) -->/.exec(body);
  return match === null ? null : { day: match[1], count: match[2] === "unread" ? null : Number(match[2]) };
}

/**
 * The comment: its first line is the KEY and the count, so the next day's streak is read from the row itself.
 * @param reading the day's reading
 */
export function renderReading(reading: Reading): string {
  const count = countOf(reading);
  const lines = [`${MARKER}${reading.day} count=${count} -->`,
    `### Approved pull requests left unqueued, ${reading.day} (UTC)`, "",
    `**${count === "unread" ? "Not known" : count} approved pull request${count === 1 ? "" : "s"} unarmed more than ${UNQUEUED_MINUTES} minutes after approval.**`];
  if (reading.listed.length > 0) lines.push(...listedRowLines(reading.listed));
  if (reading.unread.length > 0) lines.push("", `Not read, so not counted: ${reading.unread.map((row) => `${link(row)} (${cell(row.why)})`).join("; ")}.`);
  lines.push(...p90SectionLines(reading.p90), "", "_The clock runs from the approval to the first queue entry, so a check still running at the approval is in it. A merged pull request with no queue entry is not measured._",
    "_Read once a day by the work-gate tick (a11ign/agent-org#893); read-only, and a re-run edits this comment._");
  return lines.join("\n");
}

function p90SectionLines(p90: RepositoryP90[]): string[] {
  return ["", `**p90 approval-to-queue, last ${MERGED_WINDOW} merged pull requests per repository, against a target of ${P90_TARGET_MINUTES} minutes or less:**`, "",
    "| Repository | p90 (min) | Measured | Against target |", "| --- | --- | --- | --- |",
    ...p90.map((row) => `| ${row.repo} | ${row.p90Minutes === null ? "unknown" : minutesText(row.p90Minutes)} | ${row.measured} of ${row.of} | ${
      row.overTarget === null ? `not read${row.why === undefined ? "" : ` (${cell(row.why)})`}` : (row.overTarget ? "OVER" : "within")} |`)];
}

function listedRowLines(listed: Unqueued[]): string[] {
  return ["", "| Pull request | Waiting (min) | Reason |", "| --- | --- | --- |",
    ...listed.map((row) => `| ${link(row)} ${cell(row.title)} | ${row.waitingMinutes} | ${row.reason}${row.holders.length > 0 ? ` (${row.holders.join(", ")})` : ""} |`)];
}

export function writeRowComment({ reading, text, today, incidents, repo, run }: WriteRowCommentInput): PostResult {
  if (today === undefined) {
    postRowComment({ repo, row: READING_ROW, body: text, run });
    return { posted: true, how: "created", day: reading.day, count: countOf(reading), incidents };
  }
  if (today.body === text) return { posted: false, why: "unchanged", day: reading.day, incidents };
  editComment({ repo, id: today.id, body: text, run });
  return { posted: true, how: "edited", day: reading.day, count: countOf(reading), incidents };
}
