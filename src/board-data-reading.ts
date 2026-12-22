/**
 * Split out of `src/board-data.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: MEDIAN, MINUTE_MS, P90, PR_WINDOW_LIMIT, REPORT_SOURCE, ROOT, composeConflictMetrics, git, hotspotFiles, mergeLifetimeMinutes, mergeState, mergedPRNeededReconciliation, percentile, prsBy, prsClosedUnmerged, prsMerged, prsOpened. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { execFileSync } from "node:child_process";
import { sandboxGitEnv } from "./lib/git-env.ts";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { REPO } from "./project-identity.ts";
import { HOME_CHECKOUT } from "./project-config.ts";
import { asListJson, readRowsSince, sincePageSize } from "./ticket-port/rows-since.ts";

export const ROOT = HOME_CHECKOUT;

export const MINUTE_MS = 60_000;

export const MEDIAN = 0.5;

export const P90 = 0.9;

/** THE FILES THE REPORT READS OUT OF THE WORKING TREE, and the only dirt that can change an edition.
 *
 * Deliberately NOT "refuse if `git status` is non-empty". This is a shared checkout with several agents
 * working in it at once, so a guard that fires on somebody else's unrelated edit is one people disable
 * within a day — the same reason `promote:model` checks its TARGET paths rather than the whole tree.
 * Everything else the report reads is a ref (`git log main`, `origin/main..main`) or the GitHub API, and
 * neither is affected by an uncommitted file.
 *
 * The check is against `main`, not merely against HEAD, because the scheduled job runs from whatever
 * branch this checkout happens to be sitting on. A peer's branch is not dirty and would still supply a
 * `reported.json` nobody reviewed. "Uncommitted" and "committed on another branch" are different states
 * and both change what gets published, so both refuse.
 */
// RESOLVED FROM `import.meta.url`, NOT SPELLED. `spawned-paths` refuses a repo-relative program path in a
// file that spawns, and it is right to: this list is handed to git as a pathspec relative to ROOT, so a
// literal would be wrong the moment the file moves -- which is exactly what just happened when the org
// tooling became a package. Derived, it follows the file.
// The report's own file is the TOOL's location, not the project's: installed beside the project (#2875) it is outside `ROOT`, its
// relative path starts `..`, and git refuses a pathspec outside the repository. It is then not a file of this tree to be dirty.
export const REPORT_SOURCE = path.relative(ROOT, fileURLToPath(new URL("./board-report.ts", import.meta.url)));

/** Bounded PR-listing refusal, on `issues()`'s own rule: a window of more rows than this is REFUSED, because
 * reading a partial listing as the whole window is worse than refusing. (#5076: a count of pull requests, read as
 * pages of {@link sincePageSize} by a connection, so this is a whole number of pages.)
 */
export const PR_WINDOW_LIMIT = 500;

/**
 * THE FOUR FIGURES #466 EXISTS FOR, in one call. Every count states the window it was read over; the
 * conflict count separates "did not need to reconcile" from "could not tell" rather than folding an
 * uninspectable PR into a clean zero.
 *
 * #1407: the `gh` listing is handed in as `run`, and it is REQUIRED. `conflictMetrics` below hands in the live one;
 * a test hands in recorded listings, so the whole composition runs without reaching GitHub.
 * @param since the string
 * @param [deps]
 * @param deps.run #1407: the `gh` listing is handed in as `run`, and it is REQUIRED.
 */
export function composeConflictMetrics(since: string, { run }: { run?: (args: string[]) => string; } = {}) {
  const opened = prsOpened(since, { run });
  const merged = prsMerged(since, { run });
  const closedUnmerged = prsClosedUnmerged(since, { run });
  const lifetimeMinutes = mergeLifetimeMinutes(merged);
  const reconciliation = merged.map((pr) => mergedPRNeededReconciliation(pr));
  const population = new Map([...opened, ...merged, ...closedUnmerged]
    .map((pr: any) => [pr.number, pr]));
  return {
    since,
    method: "opened/merged/closed via the `pullRequests` connection read newest-first by createdAt (opened) or updatedAt (merged, "
      + "closed) back to <since>, each kept by its own createdAt/mergedAt/closedAt >= <since>, deduped by PR number for the hotspot table; lifetime is mergedAt-createdAt in "
      + "minutes over PRs merged in the window; the conflict signal walks each merged PR's own merge "
      + "commit (`git show --format=%P`, `git merge-base`, `git log --merges base..branchTip`) for a merge "
      + "commit inside its own branch history -- a proxy for 'needed to reconcile with a diverged main', "
      + "never a textual-conflict proof, since GitHub's mergeable/mergeStateStatus is a live snapshot and "
      + "reports UNKNOWN for anything already merged or closed.",
    opened: opened.length,
    merged: merged.length,
    closedUnmerged: closedUnmerged.length,
    lifetimeMinutes: { count: lifetimeMinutes.length, medianMinutes: percentile(lifetimeMinutes, MEDIAN),
      p90Minutes: percentile(lifetimeMinutes, P90) },
    reconciliation: { neededReconciliation: reconciliation.filter((r) => r === true).length,
      of: merged.length, unresolvable: reconciliation.filter((r) => r === null).length },
    hotspotFiles: hotspotFiles([...population.values()]),
  };
}

/** PRs OPENED in the window, by `createdAt`. @param {string} since @param {{run?: (args: string[]) => string}} [deps] */
export function prsOpened(since: string, { run }: { run?: (args: string[]) => string; } = {}) { return prsBy("created", since, run); }

/** PRs MERGED in the window, by `mergedAt`. @param {string} since @param {{run?: (args: string[]) => string}} [deps] */
export function prsMerged(since: string, { run }: { run?: (args: string[]) => string; } = {}) { return prsBy("merged", since, run); }

/** PRs CLOSED WITHOUT MERGING in the window -- `closed:>=` also returns merged PRs (GitHub sets
 * `closedAt` on a merge too), so this filters to the ones a merge date does not explain.
 * @param since the string
 * @param [deps]
 * @param deps.run the function
 */
export function prsClosedUnmerged(since: string, { run }: { run?: (args: string[]) => string; } = {}) {
  return prsBy("closed", since, run).filter((pr: any) => !pr.mergedAt);
}

/**
 * #5076: a CONNECTION read, not `gh pr list --search <qualifier>:>=<since>` (a GitHub SEARCH, whose allowance the installation spent). A connection cannot filter by
 * `merged:` or `closed:`, so the window is read by `createdAt` (for `created`) or `updatedAt` (the others) and each row is kept by its own time; see `rows-since.ts`.
 * `closed` reads the CLOSED state alone: GitHub's `closed:` also returned merged pull requests, and the one caller keeps only those that were not.
 * @param qualifier the literal or literal or literal
 * @param since ISO date/time
 * @param run the `gh` call, REQUIRED (#1407): `conflictMetrics` hands in
 *   the live one, a test hands in recorded listings. A defaulted one is a live `gh` call from a test suite.
 * @returns
 */
function prsBy(qualifier: "created" | "merged" | "closed", since: string, run: ((args: string[]) => string) | undefined): any[] {
  if (typeof run !== "function") {
    throw new Error(`board-data: prsBy("${qualifier}") needs a run -- it is required, because a defaulted one is `
      + "a live `gh` call (#1407: conflict-metrics.test.ts reached it on every local run).");
  }
  const select = "number title createdAt mergedAt closedAt mergeCommit{oid} files(first:100){nodes{path additions deletions}}";
  const states = { created: ["OPEN", "CLOSED", "MERGED"], merged: ["MERGED"], closed: ["CLOSED"] } as const;
  const field = { created: "createdAt", merged: "mergedAt", closed: "closedAt" } as const;
  const from = Date.parse(since);
  return readRowsSince({ run, ask: { kind: "pullRequests", states: states[qualifier], repo: REPO, select, since,
    orderBy: qualifier === "created" ? "CREATED_AT" : "UPDATED_AT", maxPages: PR_WINDOW_LIMIT / sincePageSize() } })
    .filter((pr) => Date.parse(pr[field[qualifier]]) >= from).map(asListJson);
}

/**
 * @param sortedAscending the list of number
 * @param fraction 0..1
 * @returns
 */
function percentile(sortedAscending: number[], fraction: number): number | null {
  if (sortedAscending.length === 0) return null;
  const index = Math.min(sortedAscending.length - 1, Math.max(0, Math.ceil(fraction * sortedAscending.length) - 1));
  return sortedAscending[index];
}

/** Minutes from open to merge, one per PR that carries both timestamps, ascending.
 */
export function mergeLifetimeMinutes(mergedPRs: any[]) {
  return mergedPRs
    .filter((pr) => pr.createdAt && pr.mergedAt)
    .map((pr) => (Date.parse(pr.mergedAt) - Date.parse(pr.createdAt)) / MINUTE_MS)
    .sort((a, b) => a - b);
}

/** The five (or `limit`) files touched by the most DISTINCT PRs -- a PR touching a file five times still
 * counts once, because the hazard this measures is "how many authors converged on this file", not how
 * much it changed.
 * @param prs the list
 * @param [limit]
 */
export function hotspotFiles(prs: any[], limit: number = 5) {
  const touchedBy: Map<string, Set<number>> = new Map();
  for (const pr of prs) {
    for (const file of pr.files ?? []) {
      const set = touchedBy.get(file.path) ?? new Set();
      set.add(pr.number);
      touchedBy.set(file.path, set);
    }
  }
  return [...touchedBy.entries()]
    .map(([path, prNumbers]) => ({ path, prCount: prNumbers.size }))
    .sort((a, b) => b.prCount - a.prCount || a.path.localeCompare(b.path))
    .slice(0, limit);
}

/**
 * Did a merged PR's OWN branch history contain a merge commit bringing `main` in before it finished --
 * the one signal git retains after the fact for "this branch needed to reconcile with a diverged main".
 *
 * A PROXY, NAMED AS ONE, NOT PROOF OF A TEXTUAL CONFLICT. Verified directly: a MERGED pull request's own
 * `mergeable` field reads `"UNKNOWN"` over the API (checked live, PR #503) -- GitHub does not retain
 * whether a closed or merged PR was ever `CONFLICTING`, only the live snapshot for an OPEN one. So the
 * only durable signal is structural: a merge commit inside the branch's own history (between its
 * merge-base with the previous `main` tip and its own head) means the author reconciled with `main` before
 * finishing. A routine, conflict-FREE sync (this repo's own B3/`update-branch` practice) produces the
 * identical shape to a real content conflict's resolution merge -- git does not distinguish them in a
 * commit's structure -- so this answers "needed to reconcile", never "had a textual conflict", and the
 * distinction is stated in `conflictMetrics`'s own `method` field rather than left for a reader to assume.
 *
 * `null`, never `false`, when the PR's own merge commit cannot be inspected -- a squash/rebase merge (one
 * parent, nothing to compare) or a lookup failure. Folding an uninspectable PR into "no conflict" would be
 * exactly the "refuse rather than print zero" defect this row was filed to end.
 *
 * @returns
 */
export function mergedPRNeededReconciliation(pr: { number: number; mergeCommit?: { oid?: string; }; }): boolean | null {
  const sha = pr.mergeCommit?.oid;
  if (!sha) return null;
  let parents: string[];
  try {
    parents = git(["show", "--no-patch", "--format=%P", sha]).split(/\s+/).filter(Boolean);
  } catch {
    return null;
  }
  if (parents.length !== 2) return false; // squash/rebase: one parent, nothing to reconcile
  const [previousMain, branchHead] = parents;
  try {
    const base = git(["merge-base", previousMain, branchHead]);
    const merges = git(["log", "--merges", "--format=%H", `${base}..${branchHead}`]);
    return merges.trim().length > 0;
  } catch {
    return null;
  }
}

/** Merges are read from git, and the PUSH STATE is read with them.
 *
 * Reporting merges from GitHub alone would have been wrong on the first day this ran: pushes were held
 * while a git-identity defect was fixed, so `origin/main` sat still while real work merged locally. A
 * report saying "0 merges" would have been a correct reading of the wrong ref. So the count comes from
 * local `main` and the divergence is stated rather than hidden — a flat origin/main is a hold, not a stall,
 * and the two look identical from GitHub.
 */
export function mergeState(since: string) {
  const log = git(["log", "main", "--merges", `--since=${since}`, "--format=%h\t%aI\t%s"]);
  const merges = log ? log.split("\n").map((line: string) => {
    const [sha, at, ...rest] = line.split("\t");
    return { sha, at, subject: rest.join("\t") };
  }) : [];
  let unpushed;
  try {
    unpushed = Number(git(["rev-list", "--count", "origin/main..main"]));
  } catch {
    // No origin/main to compare against (a fresh clone, a detached mirror). Reported as unknown rather
    // than as zero: "nothing is waiting to push" and "we could not ask" must never be the same line.
    unpushed = null;
  }
  return { merges, unpushed };
}

export function git(args: string[]) {
  return execFileSync("git", args,
    { encoding: "utf8", cwd: ROOT, env: sandboxGitEnv(), maxBuffer: 32 * 1024 * 1024 }).trim();
}
