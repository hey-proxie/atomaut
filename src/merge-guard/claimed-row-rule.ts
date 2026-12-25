#!/usr/bin/env node
/**
 * Arming a pull request closes the rows it names, and this module decides from the rows' claims whether any of them is someone else's. It reads the
 * claim predicate `decideClaim` from `row-claim.ts` and never a second copy, and it reads only plain values: argv parsing stays in `merge-guard.ts`,
 * which calls `refuseUnknownFlags` for the whole command.
 */
import { claimStatus, decideClaim } from "../row-claim.ts";
import { reasonKind } from "./reason-kind.ts";
import type { ClaimReasonSplit, ClosedRow, ClosedRowLabels } from "./claimed-row-rule.types.ts";
import type { GuardVerdict } from "./index.types.ts";

/**
 * The reasons arming would close a row somebody else holds, one per row. Resuming your own claimed row is not a collision, so the caller's
 * session is compared with each row's `session:*` label. Sessions share one GitHub identity, so the rule cannot see who authored a pull request.
 * Without a session, every claimed row reads as somebody else's: a check that does not know who is asking cannot vouch for the asker.
 * @param closes the rows the pull request closes, read from GitHub's `closingIssuesReferences` and never from a `Closes #N` regex over its body
 * @param session the session running the check, or null when it is not known
 */
// eslint-disable-next-line unicorn/prefer-default-parameters -- a null session is a value of its own (not known), which a default parameter would not replace
export function closingClaimReasons(closes: ClosedRow[], session: string | null): string[] {
  const reasons = [];
  for (const issue of closes) {
    const decision = decideClaim(issue.labels, session ?? "");
    if (!decision.proceed) {
      reasons.push(wouldCloseReason(issue, decision.reason));
    }
  }
  return reasons;
}

function wouldCloseReason(issue: Readonly<Pick<ClosedRow, "number" | "title">>, why: unknown): string {
  return `WOULD CLOSE #${issue.number}${issue.title ? ` "${issue.title}"` : ""}, but `
    + `${why}.\n`
    + "  Arming this PR closes that row whether or not you hold it. Confirm with whoever does, or\n"
    + "  wait -- or pass `--allow-claimed-close=<their session>` if you have already confirmed.";
}

/**
 * Split a verdict's reasons into what `--allow-claimed-close=<name>` overrides and what survives it --
 * only rows `name` actually holds (`claimedCloseCoveredBy`), never any other refusal. The override is printed, never silent, because a bypass
 * nobody can see becomes the default. It filters by the reason's shape and not the exit code: a lookup failure never has the "WOULD CLOSE #" shape,
 * so this module need not know the verdict's exit codes.
 * @param verdict the verdict whose reasons are split
 * @param verdict.reasons the refusals the verdict holds
 * @param closes the rows the pull request closes
 * @param allowClaimedClose the session named by the flag, or null when the flag is not given
 */
export function applyAllowClaimedClose(verdict: Pick<GuardVerdict, "reasons">, closes: ClosedRowLabels[], allowClaimedClose: string | null): ClaimReasonSplit {
  const covered = allowClaimedClose ? claimedCloseCoveredBy(closes, allowClaimedClose) : new Set();
  const isCoveredCollision = (reason: string) =>
    reasonKind(reason) === "CLAIMED_BY_ANOTHER_SESSION" && covered.has(issueNumberOf(reason));
  return {
    overridden: verdict.reasons.filter(isCoveredCollision),
    remaining: verdict.reasons.filter((r) => !isCoveredCollision(r)),
  };
}

function issueNumberOf(reason: string): number | null {
  const match = /^WOULD CLOSE #(\d+)/.exec(reason);
  return match ? Number(match[1]) : null;
}

/**
 * WHICH rows does `--allow-claimed-close=<confirmedWith>` actually cover? -- the check that makes the
 * flag a verifiable claim rather than an honor system.
 *
 * A row is covered when `confirmedWith` is among the REAL claimant sessions read from its own labels
 * (`claimStatus`, the same reader `decideClaim` uses) -- never merely because the flag was passed. A name
 * typed on the command line that does not match any actual claimant on the row being closed covers
 * nothing, so that row's collision reason stays refused. The flag takes a session name rather than a bare boolean so that the confirmation can be checked
 * against the same labels.
 * @param closes the rows the pull request closes
 * @param confirmedWith the session the dispatcher confirmed with
 */
export function claimedCloseCoveredBy(closes: ClosedRowLabels[], confirmedWith: string): Set<number> {
  const covered = new Set<number>();
  for (const issue of closes) {
    const status = claimStatus(issue.labels);
    if (status.claimed && status.sessions.includes(confirmedWith)) covered.add(issue.number);
  }
  return covered;
}
