/** Reading 3: the version the last completed `ci.yml` run that gates `main` ran. */
import { rows } from "../../../plugins/rows.ts";
import { NOT_FOUND } from "../../test-runs/runner-comparison.ts";
import type { RunnerFact } from "../../test-runs/runner-comparison.types.ts";
import type { GitCall } from "../tool-version.types.ts";
import type { CiReaders, CiRunTarget, CiVersion, CiVersionReaders, GatingRunOf, RunMemo, RunOfRepository } from "../tool-version-agreement.types.ts";
import { defaultGh, quietGit, why } from "./host-commands.ts";

/**
 * What a CI resolver step prints, which the detector reads. Two forms: `agent-org resolved vX.Y.Z` (a tag the project named) and, since #3534, the notice `scripts/agent-org-newest-tag.mjs`
 * emits, which a log shows as `##[notice]resolved vX.Y.Z, the newest stable of N tags, into <dir>` (the `title=agent-org` is dropped from the log). THE SECOND GROUP IS WHAT THE NOTICE MEANS:
 * the tag was the newest at the run's own time, so a release cut after the run does not make that CI "behind" (the next run takes it).
 */
export const RESOLVER_LINE = /^.*(?:\bagent-org resolved|##\[notice\]resolved) (v\d+\.\d+\.\d+)(, the newest stable of \d+ tags)?\b/m;

/**
 * The `agent-org` entry of a pnpm lockfile, as the commit its tarball names, or `null` when it has none.
 * @param lockfile the text of a pnpm lockfile
 */
export const lockedCommit = (lockfile: string): string | null => /agent-org\/tar\.gz\/([0-9a-f]{40})/.exec(lockfile)?.[1] ?? null;

/**
 * The `owner/name` an origin URL names.
 * @param url the origin's URL
 */
export const repositoryOfOrigin = (url: string): string | null => /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?\s*$/.exec(url.trim())?.[1] ?? null;

export function ciFact(checkout: string, tool: string, memo: RunMemo | undefined): RunnerFact {
  try {
    const repository = repositoryOfOrigin(quietGit(checkout)(["remote", "get-url", "origin"]));
    return repository === null ? { kind: "ci", runner: `last completed ci.yml run on ${checkout}`, unreadable: "the checkout's origin names no GitHub repository" }
      : readLastCiRun({ checkout, tool, repo: repository }, { memo });
  } catch (error) {
    return { kind: "ci", runner: `last completed ci.yml run on ${checkout}`, unreadable: why(error) };
  }
}

/**
 * READING 3, THE LAST COMPLETED `ci.yml` RUN THAT GATES `main`: the newest completed `merge_group` run (a merge queue's run is the one that decides a merge, and it lives on a
 * `gh-readonly-queue/...` branch, so `branch=main` never returns it), else the newest completed run on `main` for a repository with no queue. #3746, measured 2026-10-06: the host repository's
 * `ci.yml` last ran on a `push` to `main` on 2026-09-18 and on `merge_group` since, so the `branch=main` question answered that one failed run for ever and no event could change it.
 * Its version is what its commit's LOCKFILE names while the project pins the tool (the tarball's commit, read as the `version` in the tool's own `package.json` at that commit); once it
 * holds no entry, the tag the resolver step printed in the run's log ({@link RESOLVER_LINE}). A run that names no version is {@link NOT_FOUND}, which the comparison reports UNKNOWN.
 * @param target the checkout, the tool's checkout, and the repository whose last run is read
 * @param target.checkout the checkout whose gating run is read
 * @param target.tool the tool's checkout, which holds the tool's history
 * @param target.repo the `owner/name` of the repository
 * @param options the readers' seams
 * @param options.git reads the checkout's git history
 * @param options.toolGit reads the tool's git history
 * @param options.memo the memo of finished runs' logs
 */
export function readLastCiRun({ checkout, tool, repo }: CiRunTarget, { git = quietGit(checkout), toolGit = quietGit(tool), memo }: CiReaders = {}): RunnerFact {
  try {
    const run = rows().gatingCiRunOf({ repo, run: defaultGh });
    return run === null ? { kind: "ci", runner: `last completed ci.yml run on ${repo} main`, unreadable: "no completed run was returned" } : factOfRun({ run, repo }, { git, toolGit, memo });
  } catch (error) {
    return { kind: "ci", runner: `last completed ci.yml run on ${repo} main`, unreadable: why(error) };
  }
}

function factOfRun({ run, repo }: GatingRunOf, read: Parameters<typeof ciVersion>[1]): RunnerFact {
  const runner = `last completed ci.yml ${run.event} run (#${run.id}, ${String(run.sha).slice(0, 7)}, ${String(run.createdAt).slice(0, 10)})`;
  try {
    const { version, ...found } = ciVersion({ run, repo }, read);
    return { kind: "ci", runner, ...found, version: version ?? NOT_FOUND };
  } catch (error) {
    return { kind: "ci", runner, unreadable: why(error) };
  }
}

/**
 * The version a run ran, or `null`. The lockfile at the run's commit answers while the project still pins the tool (a commit with none, or one this checkout does not hold, simply has no entry);
 * when it holds no entry the log's resolver line does, and says whether it took the newest tag at run time.
 * @param target the run and its repository
 * @param target.run the gating run, with its id and the commit it ran
 * @param target.repo the `owner/name` of the repository
 * @param options the readers the version is read with
 * @param options.git reads the checkout's git history
 * @param options.toolGit reads the tool's git history
 * @param options.memo the memo of finished runs' logs
 */
function ciVersion({ run, repo }: RunOfRepository, { git, toolGit, memo }: CiVersionReaders): CiVersion {
  const commit = lockedCommit(lockfileAt(run.sha, git));
  if (commit !== null) return { version: JSON.parse(toolGit(["show", `${commit}:package.json`])).version ?? null };
  const memoized = memo?.get(run.id);
  if (memoized !== undefined) return memoized;
  const found = RESOLVER_LINE.exec(rows().ciRunLogOf({ repo, id: run.id, run: defaultGh }));
  const resolved = { version: found?.[1] ?? null, resolvesNewest: found?.[2] !== undefined };
  memo?.set(run.id, resolved);
  return resolved;
}

/**
 * @param sha the commit whose lockfile is read
 * @param git runs a git command
 * @returns the lockfile at a commit, empty when there is none
 */
function lockfileAt(sha: string, git: GitCall): string {
  try {
    return git(["show", `${sha}:pnpm-lock.yaml`]);
  } catch {
    return "";
  }
}
