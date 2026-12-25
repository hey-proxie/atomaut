/**
 * The order for open pull requests whose `Closes` reference GitHub resolves to nothing, repo-wide (#2823), and the reading that finds them.
 */

import { extractClosesDeclaration } from "../../acceptance-commands/acceptance-report-and-closure.ts";
import { isRepoWideResolutionFault as isRepositoryWideResolutionFault, recentClosesSiblings } from "../../closes-mismatch-check.ts";
import { subjectMention } from "../../review/review-attribution.ts";
import { standingText } from "../vocabulary.ts";
import type { ClosesUnresolvedOrder, ClosingIssueReference } from "./closes-unresolved-orders.types.ts";

/**
 * ONE order, to `product-manager`, while GitHub resolves no closing reference for the open pull requests that declare one
 * (#2823). `closes-mismatch-check.ts` used to print "Tell `product-manager`" into a CI log for this and nothing reads a
 * CI log for an instruction: all 8 open PRs failed `gate` for ~2h on 2026-09-30 before the chairman noticed idle agents.
 * It now PASSES with a warning (#2822), which is quieter still, so the gate says it. NOT `pr-checks-failing`: that tells an
 * AUTHOR to fix a branch, and this fault is on no branch.
 *
 * KEYED ON THE SET OF PULL REQUESTS, so it is asked once per condition and stops the moment a PR resolves (the rule then
 * no longer holds). JUDGMENT: the answer is durable, and an action cause's expiry would re-ask an unchanged set.
 * @param prs the open pull requests, or null when they were not read
 * @param now the current time in milliseconds, for how long the oldest has stood
 */
export function closesUnresolvedOrders(prs: any[] | null, now: number = Date.now()): ClosesUnresolvedOrder[] {
  const held = closesUnresolvedPrs(prs);
  return held.length === 0 ? [] : [closesUnresolvedOrder(held, now)];
}

function closesUnresolvedOrder(held: any[], now: number) {
  const discriminator = held.map((pr) => Number(pr.number)).toSorted((a, b) => a - b).join("+");
  return {
    session: "product-manager",
    cause: "closes-unresolved-repo-wide",
    subject: "closes-resolution",
    discriminator,
    prompt: closesUnresolvedPrompt(held, oldestStandingOf(held, now)),
    causeKey: `product-manager/closes-unresolved-repo-wide/${discriminator}`,
  };
}

function oldestStandingOf(held: any[], now: number): string {
  const oldestMs = Math.min(...held.map((pr) => Date.parse(pr.createdAt)).filter((t) => Number.isFinite(t)));
  return Number.isFinite(oldestMs) ? `, the oldest open ${standingText(now - oldestMs)}` : "";
}

function closesUnresolvedPrompt(held: any[], standing: string): string {
  return `GitHub resolves NO closing reference for ${held.length} open pull requests that each declare a \`Closes\` `
    + `row (${held.map((pr) => subjectMention(pr)).join(", ")}${standing}). `
    + "GitHub resolved nothing for these, nor for the three newest siblings of each, so the fault is GitHub's or the "
    + "repo's and is on no branch -- do NOT send their authors to fix a body.\n"
    + "`closes-mismatch-check.ts` PASSES them with a warning and the post-merge closer closes the declared rows from "
    + "the body, so nothing is blocked; the reader is needed for the rest: check whether GitHub is degraded, that the "
    + "closer ran for each merge since, and file a row if it persists. This order stops by itself when any of them "
    + "resolves.";
}

/**
 * The open pull requests that declare a `Closes` number and that GitHub resolved NOTHING for -- but only while that is
 * REPO-WIDE, by `isRepoWideResolutionFault`'s own three-sibling rule (#2823). `[]` when the condition does not hold,
 * and a PR whose `closingIssuesReferences` was not read (a fixture, a refused field) is neither declared-and-unresolved
 * nor a sibling: an absent field is "not asked", never "resolved nothing".
 * @param prs the open pull requests, or null when they were not read
 */
export function closesUnresolvedPrs(prs: any[] | null): any[] {
  const newestFirst = declaringCandidatesOf(prs);
  const asLookup = newestFirst.map(({ pr, resolved }) => ({ number: Number(pr.number), body: pr.body, resolved }));
  const held = newestFirst.filter(({ pr, declared, resolved }) =>
    isRepositoryWideResolutionFault({ declared, resolved }, recentClosesSiblings(asLookup, Number(pr.number))));
  return held.map(({ pr }) => pr).toSorted((a, b) => Number(a.number) - Number(b.number));
}

// eslint-disable-next-line unicorn/prefer-default-parameters -- `prs` may be `null` (not read), which an undefined-only default would not cover
function declaringCandidatesOf(prs: any[] | null) {
  const candidates = (prs ?? [])
    .filter((pr) => Array.isArray(pr.closingIssuesReferences) && typeof pr.body === "string")
    .map((pr) => ({ pr, declaration: extractClosesDeclaration(pr.body) }))
    .flatMap(({ pr, declaration }) => declaration.kind === "closes" && declaration.numbers.length > 0
      ? { pr, declared: declaration.numbers,
        resolved: pr.closingIssuesReferences.map((issue: ClosingIssueReference) => Number(issue.number)) }
      : []);
  return candidates.toSorted((a, b) => Number(b.pr.number) - Number(a.pr.number));
}
