// @ts-check
/** The reports the body of a ticket's pull request is checked with: CI's own, and the record of the pre-PR review. */

import type { BodyReport } from "../../../acceptance-commands/acceptance-report-and-closure.ts";
import { CI_BODY_REPORTS } from "../../../acceptance-commands/acceptance-report-and-closure.ts";
import { refuse,ticketClosesReport } from "../../ticket-source/ticket-references.ts";
import type { BodyReportsOptions, PreReviewReport } from "./body-reports.types.ts";

/** A `Pre-PR review:` line, at the start of a line or after a list marker, as a worker writes it: the skill's name and what it changed. */
const PRE_REVIEW_LINE = /^\s*(?:[-*]\s+)?(?:\*\*|__)?Pre-PR review:(?:\*\*|__)?\s*(\S.*)$/gm;

/**
 * The body reports `checkBody` runs for a ticket: CI's own list, with its `closes` report replaced by the ticket's. Every other report, the acceptance
 * one first, is CI's unchanged; `class` prints NOT CHECKED, since a ticket has no labels a row would. When the machine names a pre-PR review skill, the body
 * must record that it ran, last; with none, the list is exactly the one without it. `acceptance: false` leaves the acceptance report out: a host that
 * declares no project has no CI that reads an acceptance file, so a body is not refused for lacking one.
 * @param key the ticket's key
 * @param given the pre-PR review skill the machine names and the tracker's two words, and the report options
 * @param given.prReview the pre-PR review skill the machine names, or null
 * @param given.keywords the tracker's two words
 * @param given.acceptance whether the acceptance report is listed, true by default
 */
export function ticketBodyReports(key: string, given: BodyReportsOptions): BodyReport[] {
  const { prReview, keywords, acceptance = true } = given;
  const reports: BodyReport[] = CI_BODY_REPORTS.filter((report) => acceptance || report.name !== "acceptance").map((report) => (report.name === "closes" ? { name: report.name, report: ({ body }) => ticketClosesReport(body, key, keywords) } : report));
  return prReview === null ? reports : [...reports, { name: "pr-review", report: ({ body }) => preReviewReport(body, prReview) }];
}

/**
 * THE PRE-PR REVIEW, recorded: the body says the machine's pre-PR review skill ran on the whole diff, in a `Pre-PR review:` line that names it (A11-86).
 * A line that names another skill, or none, is no record of this one, so the create is refused and nothing is sent. A word, not a substring: `a11ign:clean-code-review-v2` is another skill, as the hook's exact match reads it. Backticks and bold marks around it are markdown.
 * @param body the ticket run's body
 * @param skill the skill the machine names
 */
export function preReviewReport(body: string, skill: string): PreReviewReport {
  const isNamed = body.matchAll(PRE_REVIEW_LINE).some(([, rest]) => rest.replaceAll(/[`*]/g, "").split(/[\s;,()]+/).some((word) => word.replace(/\.$/, "") === skill));
  if (isNamed) return { ok: true, lines: [`PR-REVIEW: ${skill} -- the body records that it ran`] };
  return refuse(`PR-REVIEW: MISSING -- the body needs a \`Pre-PR review: ${skill} ran on the whole diff; it changed: <what, or nothing>\` line, since this machine `
    + `requires that review before a pull request (A11-86). Nothing was sent to GitHub.`);
}
