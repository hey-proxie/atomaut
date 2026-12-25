/**
 * Section 4 of the queue table: the checks that were not green on the last commits on main, counted by name, and how each one reads.
 */
import type { SectionReading } from "./index.types.ts";
import type { CheckConclusion, CheckRunResult, MergedCommit, MergeStamp, NonSuccessTally } from "./merged-checks-section.types.ts";

/**
 * SUCCESS, SKIPPED and NEUTRAL are not red, because `gate`'s own loop treats skipped as success, or every path-filtered job would read as a failure.
 * CANCELLED is a run superseded by a newer run on the same ref, so it is not a verdict about the commit. An empty conclusion is a run still in flight, which is not a verdict either.
 * A mistake in this list reads as a red that is not one, which is the direction that gets acted on.
 */
export const NOT_RED = ["SUCCESS", "SKIPPED", "NEUTRAL", "CANCELLED", ""];

/**
 * An empty list is a quiet repository and needs no window, but merged PRs whose times could not be read are a failed lookup, and only that may make the table incomplete. Collapsing them would report a quiet hour as a broken one.
 * @param merged the merged commits on main, or null when they could not be listed
 * @param required the required check names on main, or null when they could not be read
 * @returns the section's lines, and whether it is incomplete
 */
export function renderMergedChecks(merged: any[] | null, required: string[] | null): SectionReading {
  if (!merged) return { lines: ["   ? could not list merged PRs"], incomplete: true };
  const since = windowOf(merged);
  const isTimesMissing = merged.length > 0 && since === null;
  const header = merged.length === 0
    ? "   (no merged PRs in range)"
    : `   since ${since ?? "(merge times unreadable)"}`;
  const { byName, unreadable } = nonSuccessByName(merged);
  const lines = [header, ...(byName.size === 0 ? ["   none"] : nameLines(byName, merged.length, required))];
  if (unreadable.length > 0) lines.push(`   ? checks unreadable on #${unreadable.join(", #")}`);
  return { lines, incomplete: unreadable.length > 0 || isTimesMissing || required === null };
}

function nameLines(byName: Map<string, (number | null)[]>, total: number, required: string[] | null): string[] {
  return [...byName]
    .toSorted((a, b) => b[1].length - a[1].length)
    .map(([name, prsWith]) => `   ${name.padEnd(18)} ${prsWith.length} of ${total}  `
      + `(#${prsWith.slice(0, 6).join(", #")}${prsWith.length > 6 ? ", ..." : ""})${blockingWord(name, required)}`);
}

function blockingWord(name: string, required: string[] | null): string {
  if (required === null) return "  (required? unknown)";
  return required.includes(name) ? "  ** REQUIRED -- this one blocks **" : "  (non-blocking)";
}

/**
 * The window these merged PRs span: the oldest merge time among them.
 * @param merged the merged PRs, each with its merge time
 */
export function windowOf(merged: MergeStamp[]) {
  const stamps = merged.map((pr) => pr.mergedAt).filter((t): t is string => typeof t === "string");
  return stamps.length === 0 ? null : stamps.toSorted((a, b) => (a < b ? -1 : Number(a > b)))[0];
}

/**
 * PURE. Section 4's tally: which check names were non-success on these merged PRs' heads.
 * Counted BY NAME rather than by PR, because one check red on ten PRs and ten checks red on one PR are different faults and must not print the same.
 * A commit's `number` is null when nothing merged it. A direct push to main is still red, and it is exactly what this section exists to surface, so it is carried rather than dropped.
 * @param merged the merged commits on main, each with its PR number and its check runs, or null when they could not be read
 */
export function nonSuccessByName(merged: MergedCommit[]): NonSuccessTally {
  const byName = new Map<string, (number | null)[]>();
  const unreadable: (number | null)[] = [];
  for (const pr of merged) {
    if (pr.checks === null) unreadable.push(pr.number);
    else recordRedChecks(byName, pr.number, pr.checks);
  }
  return { byName, unreadable };
}

/**
 * Adds the PR number under each red check's name, so each name lists the PRs it was red on.
 * @param byName the PR numbers by check name, updated in place
 * @param number the PR whose checks these are, or null when nothing merged it
 * @param checks the PR's check runs
 */
function recordRedChecks(byName: Map<string, (number | null)[]>, number: number | null, checks: CheckRunResult[]): void {
  const red = checks.filter(isRed);
  for (const check of red) {
    byName.set(check.name, [...(byName.get(check.name) ?? []), number]);
  }
}

/**
 * Section 4's decider only: merged commits on `main` carry no `hold:` label. Open PRs use `brokenCheckNames`, because a hold turns two jobs red on purpose and this predicate cannot tell that from a breakage.
 * @param check the check run, with its conclusion
 * @param check.conclusion the conclusion the check run reached, or null while it is in flight
 */
export function isRed(check: CheckConclusion) {
  return !NOT_RED.includes((check.conclusion ?? "").toUpperCase());
}