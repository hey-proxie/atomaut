/**
 * The "no summary" comment on the board's issue: posted once a day, by whichever actor gets there first.
 */

import { rows } from "../../plugins/rows.ts";
import { gh, REPO } from "../board-data.ts";
import type { AbsenceNotice, AbsencePosting } from "./absence-comment.types.ts";

/**
 * Post the "no summary" comment, once per DAY rather than once per run: a warning that repeats is a warning people filter.
 * The marker is read from the issue, not from either actor's memory, so when a second actor runs the check it finds the warning already posted. `run` is injected so a test can drive both orders.
 * @param given the day, the issue, whether this is the 07:15 reminder and the `gh` runner
 * @param given.day the edition's date
 * @param given.issue the issue the comment is posted on
 * @param given.reminder whether this is the 07:15 reminder, which words its deadline differently
 * @param given.run runs `gh` with the given arguments and returns its output
 * @returns whether a comment was written (false = already reported for this date)
 */
export function postAbsence({ day, issue, reminder, run = gh }: AbsencePosting): boolean {
  const marker = noSummaryMarker(day);
  const existing = rows().commentBodiesOfIssue({ repo: REPO, number: issue, run });
  if (existing.some((body) => body.includes(marker))) {
    console.error("(already reported for this date; not commenting again)");
    return false;
  }
  rows().commentOnIssue({ repo: REPO, issue, run, body:
    absenceComment({ day, reminder }) });
  console.error(`reported on https://github.com/${REPO}/issues/${issue}`);
  return true;
}

function noSummaryMarker(day: string): string {
  return `no summary for ${day}`;
}

function absenceComment(notice: AbsenceNotice): string {
  return absenceCommentReason(notice) + absenceCommentRequest(notice);
}

function absenceCommentReason({ day, reminder }: AbsenceNotice): string {
  return `**There is ${noSummaryMarker(day)} (${day}), so today's 08:00 edition will refuse and no document will be `
    + "published.**\n\nThe summary is written by hand, by design: a summary a machine assembled from the "
    + "sections below it is what the board explicitly forbade, so there is no fallback and this warning "
    + `does not write one. It reports the absence ${reminder ? "forty-five minutes" : "fifteen minutes"} `
    + "before the edition renders, so a person can close it.\n\n";
}

function absenceCommentRequest({ day, reminder }: AbsenceNotice): string {
  return `Write at most 120 words in \`docs/board/summaries/${day}.md\`, answering: are we on the date, what `
    + "changed since yesterday, what must the board decide today. **Do not restate a count the document "
    + "computes** — it goes stale between writing the summary and rendering the edition, which happened "
    + `on the first day.\n\n*Posted automatically at ${reminder ? "07:15" : "07:45"} London by the summary `
    + "check. It generates no summary text.*";
}
