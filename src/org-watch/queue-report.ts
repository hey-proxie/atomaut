/**
 * The open PRs' checks, counted by conclusion, and the ones that need a person.
 */

import type { CheckOutcomeFields, NamedCheck, QueueFailing, QueuePr, QueueReport } from "../org-watch.types.ts";

/**
 * The open PRs' checks, counted by conclusion, and the ones that need a person.
 *
 * A PR is NAMED when it carries a failing check; the count alone is the summary and the names are the
 * action. A refused read is passed as `null`, never `[]`, because an empty list reads as an empty queue: a refused `gh` exits non-zero with empty output, so a caller that keeps the exit status can tell the two apart.
 * An empty queue is still `examined: 0` and fine; answering `refused` whenever unsure would block every quiet morning.
 * It is one of the unreadable reads (a 502, an empty list, a stopped list) that must not return what a healthy read returns.
 * @param prs the open PRs with their checks, or `null` when the read was refused
 */
export function queueReport(prs: QueuePr[] | null): QueueReport {
  if (prs === null) return refusedQueue();
  let counts: Record<string, number> = {};
  const failing: QueueFailing[] = [];
  for (const pr of prs) {
    counts = countsWith(counts, pr.checks);
    failing.push(...failingEntriesOf(pr));
  }
  return { refused: false, counts, failing, examined: prs.length };
}

function refusedQueue(): QueueReport {
  return { refused: true, counts: {}, failing: [], examined: null,
    why: "the queue could not be read -- a refused `gh` call exits non-zero with empty output, so this "
      + "is NOT an empty queue and must not be reported as one (#1286)" };
}

function countsWith(counts: Record<string, number>, checks: QueuePr["checks"]): Record<string, number> {
  const merged = { ...counts };
  const outcomes = byConclusion(checks);
  for (const [key, n] of Object.entries(outcomes)) merged[key] = (merged[key] ?? 0) + n;
  return merged;
}

function failingEntriesOf(pr: QueuePr): QueueFailing[] {
  const jobs = pr.checks.filter((c) => c.conclusion === "failure").map((c) => c.name);
  return jobs.length > 0 ? [{ number: pr.number, jobs }] : [];
}

/**
 * The queue, aggregated by conclusion. Never `head`, `tail` or `grep -v` first and then a conclusion over the remainder: that turns a partial read into an apparently exhaustive one.
 * Newest per name is deliberately not done here: this takes the checks it is given, and the caller that reads them from the API owns that narrowing, since two narrowings in one function is how a superseded run came to be counted twice.
 * @param checks the checks to count, as the API gives them
 */
export function byConclusion(checks: NamedCheck[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const check of checks) {
    counts[outcomeOf(check)] = (counts[outcomeOf(check)] ?? 0) + 1;
  }
  return counts;
}

/**
 * One check's outcome, normalised, because the same question has three spellings across `gh`'s own sources:
 *
 * ```
 * gh api .../check-runs        conclusion: null        status: "in_progress"   lower case
 * gh run list --json           conclusion: ""          status: "in_progress"   lower case
 * gh pr list statusCheckRollup conclusion: "SKIPPED"   status: "COMPLETED"     UPPER CASE
 * ```
 *
 * Two traps, and this function exists for both. `??` falls back on `null` and **not** on `""`, so the
 * middle row buckets under the empty string -- a count labelled with nothing, which reads as a category
 * nobody recognises rather than as the pending run it is. And the third row makes `SUCCESS` and `success`
 * two buckets of the same outcome, so a population split across sources sums correctly and reports wrongly.
 *
 * A counter whose whole job is "count the population by outcome" must not invent an outcome, and the
 * empty-string bucket is exactly that. Lower-cased and emptiness-tolerant here, once, rather than at each
 * of the three call sites this will grow.
 * @param check the check, as either source reports it
 * @param check.conclusion the check's conclusion, which is `null` or empty while it runs
 * @param check.status the check's status
 */
function outcomeOf({ conclusion, status }: CheckOutcomeFields): string {
  return presentWord(conclusion) ?? presentWord(status) ?? "unknown";
}

const presentWord = (value: unknown) =>
  (typeof value === "string" && value.trim() !== "" ? value.trim().toLowerCase() : null);
