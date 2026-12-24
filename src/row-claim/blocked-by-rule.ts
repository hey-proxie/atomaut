#!/usr/bin/env node
// @ts-check
import { REPO } from "../project/project-identity.ts";
import { lookup } from "../merge-guard/lookups.ts";
import { rows } from "../plugins/rows.ts";

/** The literal header a measurement comment must start its claim with -- a marker, not a sentence this
 * code parses for meaning, so the check stays "does the shape exist" rather than "is the claim true". */
export const MEASUREMENT_MARKER = "Blocked-by measurement:";

const NO_OWN_PR_REASON = "there is no PR of this session's own to attach a measurement comment to -- a row IN BUILD "
  + "has none, which is what puts it in build. `--blocked-by` cannot excuse it: finish that row, or "
  + "`row-claim.ts decline <n> --session=<name>` to give it back, then claim";

/**
 * THE VERDICT: given the claimant's own (unhealthy, per `ownPrHealthReason`) open PR and the raw
 * `--blocked-by=` flag value, may B2 be released for this claim? Every refusal names exactly what is missing.
 * B2 refuses a new claim while the claimant's own open PR is open, which is right for a worker abandoning a broken PR
 * and wrong for one that cannot go green until another row lands.
 * A flag alone is an override, so the override fires only when a measurement comment exists on that PR.
 * A failed lookup refuses here, unlike `own-pr-health-rule.ts`, which fails open, because an override that a failed
 * lookup can reach would fire on assertion alone.
 * A row in build has no PR by definition, so naming the missing PR alone would be a refusal nobody can follow; the
 * refusal names the door that exists instead.
 * @param ownPr the claimant's own unhealthy open PR, or `null` when its row is in build and has none
 * @param blockedByFlagValue the raw `--blocked-by` flag value, such as `#731`
 * @param deps the run function, and the tracker both reads are made against
 * @param deps.run the function that runs a `gh` command and returns its output
 * @param deps.repo the tracker both reads are made against
 */
export function resolveBlockedByOverride(ownPr: { number: number; state: "OPEN" | "MERGED" | "CLOSED"; reasons: string[]; } | null, blockedByFlagValue: string, { run, repo = REPO }: { run: (args: string[]) => string; repo?: string; }): { ok: true; blockedByIssueNumber: number; ownPrNumber: number; measurementComment: string; } |
{ ok: false; reason: string; } {
  const blockedByIssueNumber = parseBlockedByFlag(blockedByFlagValue);
  if (blockedByIssueNumber === null) return refusal(`--blocked-by=${blockedByFlagValue} is not a valid issue reference -- use --blocked-by=#N`);
  if (ownPr === null) return refusal(NO_OWN_PR_REASON);
  const measurement = measurementCommentOf(ownPr.number, { run, repo });
  if (!measurement.ok) return measurement;
  const blocker = blockerOpenVerdict(blockedByIssueNumber, { run, repo });
  if (!blocker.ok) return blocker;
  return { ok: true, blockedByIssueNumber, ownPrNumber: ownPr.number, measurementComment: measurement.comment };
}

function refusal(reason: string): { ok: false; reason: string; } {
  return { ok: false, reason };
}

function measurementCommentOf(prNumber: number, { run, repo }: { run: (args: string[]) => string; repo: string; }): { ok: true; comment: string; } | { ok: false; reason: string; } {
  const comments = lookupOwnPrComments(prNumber, { run, repo });
  if (comments === null) return refusal(`could not read #${prNumber}'s comments -- refusing to override B2 without proof`);
  const measurementComment = findMeasurementComment(comments);
  if (!measurementComment) {
    return refusal(`#${prNumber} carries no measurement comment -- --blocked-by needs one on that PR `
      + `starting with "${MEASUREMENT_MARKER}", naming every failing assertion (deduplicated across `
      + "jobs, read from the newest run per check name) and stating it lies outside the PR's diff");
  }
  return { ok: true, comment: measurementComment };
}

function blockerOpenVerdict(blockedByIssueNumber: number, { run, repo }: { run: (args: string[]) => string; repo: string; }): { ok: true; } | { ok: false; reason: string; } {
  const blockerState = lookupIssueOpenState(blockedByIssueNumber, { run, repo });
  if (blockerState === null) {
    return refusal(`could not confirm #${blockedByIssueNumber}'s state -- refusing to override B2 on an `
      + "unverified blocker");
  }
  if (blockerState !== "OPEN") {
    return refusal(`#${blockedByIssueNumber} is ${blockerState.toLowerCase()}, not open -- a landed blocker `
      + "is not a blocker; finish the PR instead of overriding B2");
  }
  return { ok: true };
}

/**
 * @param issueNumber the number of the issue whose open state is read
 * @param deps the run function, and the tracker the issue lives in
 * @param deps.run the function that runs a `gh` command and returns its output
 * @param deps.repo the tracker the issue lives in
 */
export function lookupIssueOpenState(issueNumber: number, { run, repo = REPO }: { run: (args: string[]) => string; repo?: string; }): string | null {
  return lookup(() => rows().stateOfRow(repo, issueNumber, run));
}

/**
 * The own pull request B2 found is one that the tracker's `closedByPullRequestsReferences` named, so its comments are read from that same tracker.
 * @param prNumber the number of the claimant's own pull request
 * @param deps the run function, and the tracker the pull request is read from
 * @param deps.run the function that runs a `gh` command and returns its output
 * @param deps.repo the tracker the claimant's rows live in
 */
export function lookupOwnPrComments(prNumber: number, { run, repo = REPO }: { run: (args: string[]) => string; repo?: string; }): string[] | null {
  return lookup(() => rows().readPullComments({ repo, number: prNumber, run }).map((comment) => comment.body));
}

/**
 * Pure: does ANY of `comments` look like the measurement required here -- the marker, a claim that the
 * listed assertions sit outside the diff, and at least one bulleted line naming one of them. Returns the FIRST qualifying body, or `null`.
 * It checks that a qualifying comment exists and never judges whether the assertions lie outside the diff: that is the session's own
 * measurement, and re-deriving it would re-implement the failing test's semantics. Deduplication per check name is a property of how
 * the comment was written, which this shape check cannot see.
 * @param comments the bodies of the comments on the claimant's own pull request
 */
export function findMeasurementComment(comments: readonly string[]): string | null {
  return comments.find(isMeasurementComment) ?? null;
}

/**
 * Whether `body` carries the marker, says the assertions sit outside the diff, and lists at least one.
 * @param body the text of one comment
 */
function isMeasurementComment(body: string): boolean {
  if (typeof body !== "string" || !body.includes(MEASUREMENT_MARKER)) return false;
  const lower = body.toLowerCase();
  if (!lower.includes("outside") || !lower.includes("diff")) return false;
  return body.split("\n").some((line) => /^\s*-\s+\S/.test(line));
}

/**
 * Pure: `"#731"` or `"731"` -> `731`; anything else -> `null`.
 * @param value the raw flag value, which may be undefined
 */
export function parseBlockedByFlag(value: string | undefined): number | null {
  if (typeof value !== "string") return null;
  const match = value.match(/^#?(\d+)$/);
  if (!match) return null;
  const blockerNumber = Number(match[1]);
  return Number.isInteger(blockerNumber) && blockerNumber > 0 ? blockerNumber : null;
}

/**
 * The exception text `writeRowLabels` posts as an issue comment on the row being claimed, once `resolveBlockedByOverride` has accepted it.
 * @param given the accepted override: the blocker's issue number and the claimant's own PR number
 * @param given.blockedByIssueNumber the issue the claim is blocked by
 * @param given.ownPrNumber the claimant's own open PR, which carries the measurement comment
 */
export function blockedByExceptionNote({ blockedByIssueNumber, ownPrNumber }: { blockedByIssueNumber: number; ownPrNumber: number; }): string {
  return `--blocked-by=#${blockedByIssueNumber} accepted: #${ownPrNumber} (this session's own open PR) `
    + "carries a measurement comment showing every failing assertion, deduplicated per check from the "
    + `newest run, outside its diff -- and #${blockedByIssueNumber} is confirmed open. B2 (one PR in `
    + "flight per session) is released for this claim on that basis.";
}
