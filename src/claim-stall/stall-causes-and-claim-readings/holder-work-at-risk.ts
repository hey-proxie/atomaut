/** Whether a claim's holder holds work that exists nowhere else: its worktree, its branch, and the clone worktrees of a merged pull request in another tracked repository. */

import { cloneOfKey } from "../../project/clone-of-key.ts";
import { ownsPr } from "../../pulls/pr-ownership.ts";
import { Unreadable, mustGit, type HostReads } from "./git-reads.ts";

/**
 * THE ONE PREDICATE for whether the holder holds work that exists nowhere else, for the gate's readings AND `performRelease`'s fresh re-read (which
 * would otherwise be blind in the same place, and so could not catch what the gate missed): {@link workAtRisk} on the claim record's tree, and, when
 * the merged pull request is in ANOTHER tracked repository, {@link workAtRiskInPrRepository} too.
 * @param io the git, filesystem and label reads
 * @param given the claim's worktree, branch and repository, and the merged pull request when it is in another tracked repository
 * @param given.worktree the claim's worktree, or null
 * @param given.branch the claim's branch, or null
 * @param given.repo the home repository
 * @param given.merged the merged pull request in another tracked repository, or absent when it is in the home repository
 * @param given.merged.repoKey the key of the repository the merged pull request is in
 * @param given.merged.head the merged pull request's head branch
 * @param given.merged.claimant the claim the pull request is read against
 */
export function holderWorkAtRisk(io: HostReads, { merged, ...home }: {
        worktree: string | null; branch: string | null; repo: string;
        merged?: { repoKey: string; head?: string; claimant: import("../../pulls/pr-ownership.ts").Claim; };
    }): ReturnType<typeof workAtRisk> {
  const here = workAtRisk(io, home);
  if (merged === undefined) return here;
  const there = workAtRiskInPrRepository(io, merged);
  return combined([here, there], there.trees);
}

/**
 * WHETHER THE HOLDER HOLDS WORK THAT EXISTS NOWHERE ELSE -- one predicate for the stall's keep-work (7), the blocked
 * release (8) and the merged release (10), because "the same reading" was the row's own instruction.
 *
 *   dirty     a file in the worktree that git would not lose to a checkout
 *   unpushed  a commit reachable from HEAD and from NO remote-tracking ref -- exactly "exists nowhere else", where "ahead
 *             of origin/main" would call a pushed branch unpushed
 *
 * `unknown` is a third answer and never `none`: git that will not answer is not a clean tree, and the callers that RELEASE
 * refuse on it. No worktree and no local branch is `none` -- there is nothing on this host to lose.
 *
 * IT ASSUMES A MERGE KEEPS THE BRANCH'S COMMITS reachable from `origin/main` (a MERGE COMMIT, which is what this repository's merge queue
 * makes -- read live at the first run: the merged branches of #2220 and #2188 both read `none`). A SQUASH-merging repository would leave the
 * branch's commits on no remote once its remote branch is pruned, and the merged release would read `at-risk` and never fire.
 *
 * @param io the HostReads
 * @param where `repo` is any checkout of the repository
 * @param where.worktree the string or literal
 * @param where.branch the string or literal
 * @param where.repo `repo` is any checkout of the repository
 * @returns
 */
export function workAtRisk(io: HostReads, { worktree, branch, repo }: { worktree: string | null; branch: string | null; repo: string; }): { state: "none" | "at-risk" | "unknown"; dirty: number; unpushed: number; why?: string; trees?: string[]; } {
  try {
    if (worktree !== null && io.exists(worktree)) return worktreeAtRisk(io, worktree);
    return branchAtRisk(io, { branch, repo });
  } catch (err) {
    if (!(err instanceof Unreadable)) throw err;
    return { state: "unknown", dirty: 0, unpushed: 0, why: err.message };
  }
}

function worktreeAtRisk(io: HostReads, worktree: string): ReturnType<typeof workAtRisk> {
  const dirty = mustGit(io.git, worktree, ["status", "--porcelain", "--untracked-files=all"])
    .split("\n").filter((line) => line.trim() !== "").length;
  const unpushed = Number(mustGit(io.git, worktree, ["rev-list", "--count", "HEAD", "--not", "--remotes"]).trim());
  return { state: dirty > 0 || unpushed > 0 ? "at-risk" : "none", dirty, unpushed };
}

function branchAtRisk(io: HostReads, { branch, repo }: { branch: string | null; repo: string; }): ReturnType<typeof workAtRisk> {
  if (branch === null) return { state: "none", dirty: 0, unpushed: 0 };
  const ref = io.git(repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
  if (ref.status === 1) return { state: "none", dirty: 0, unpushed: 0 };
  if (ref.status !== 0) throw new Unreadable(`git rev-parse refs/heads/${branch} exited ${ref.status}`);
  const unpushed = Number(mustGit(io.git, repo, ["rev-list", "--count", `refs/heads/${branch}`, "--not", "--remotes"]).trim());
  return { state: unpushed > 0 ? "at-risk" : "none", dirty: 0, unpushed };
}

/**
 * Several readings as one: `unknown` outranks `at-risk` outranks `none`, the counts add, and the trees that were READ ride along so a live reading can
 * name them.
 * @param readings the readings to combine
 * @param trees the worktrees that were read, if any
 */
function combined(readings: ReturnType<typeof workAtRisk>[], trees: string[] = []): ReturnType<typeof workAtRisk> {
  const unknown = readings.find((r) => r.state === "unknown");
  const dirty = readings.reduce((n, r) => n + r.dirty, 0);
  const unpushed = readings.reduce((n, r) => n + r.unpushed, 0);
  if (unknown !== undefined) return { state: "unknown", dirty, unpushed, ...(unknown.why === undefined ? {} : { why: unknown.why }), trees };
  return { state: dirty > 0 || unpushed > 0 ? "at-risk" : "none", dirty, unpushed, trees };
}

/**
 * THE WORK THE HOLDER HOLDS IN THE REPOSITORY A MERGED PULL REQUEST WAS IN. #3390's claim named a branch in THIS repository and its work was a
 * worktree of the `a11ign/agent-org` clone on another branch, so a read of the claim record's tree alone saw a clean, untouched one and would have
 * released a holder with a follow-up dirty or unpushed THERE. The trees read are the clone's worktrees on a branch `ownsPr` says is the holder's (the
 * claimed branch, one ending `-<row>`) or on the merged pull request's own head: the test the pull request itself was found by, not a naming convention.
 *
 * FAILS TOWARD REFUSING, as {@link workAtRisk} does: no declared clone, a clone that cannot be listed, or a tree that cannot be read is `unknown`, never
 * "no worktree, so nothing to lose". A clone that LISTED and holds no tree of the holder's is `none`, which is an answer.
 * @param io the git and clone reads
 * @param given the merged pull request's repository, head and claimant
 * @param given.repoKey the key of the repository the pull request is in
 * @param given.head the pull request's head branch, if known
 * @param given.claimant the claim the pull request is read against
 */
export function workAtRiskInPrRepository(io: HostReads, { repoKey, head, claimant }: { repoKey: string; head?: string; claimant: import("../../pulls/pr-ownership.ts").Claim; }): ReturnType<typeof workAtRisk> {
  const found = (io.cloneOf ?? cloneOfKey)(repoKey);
  if ("refusal" in found) return { state: "unknown", dirty: 0, unpushed: 0, why: `no clone of \`${repoKey}\` to read (${found.refusal})`, trees: [] };
  const listed = io.git(found.clone, ["worktree", "list", "--porcelain"]);
  if (listed.status !== 0) {
    return { state: "unknown", dirty: 0, unpushed: 0, why: `\`git worktree list\` in ${found.clone} exited ${listed.status}`, trees: [] };
  }
  const holders = worktreesListed(listed.out)
    .filter((t) => t.branch !== null && ((head !== undefined && t.branch === head) || ownsPr(claimant, { headRefName: t.branch }) !== null));
  const reads = holders.map((t) => ({ path: t.path, ...workAtRisk(io, { worktree: t.path, branch: t.branch, repo: found.clone }) }));
  return combined(reads.map((r) => ({ ...r, why: r.why === undefined ? undefined : `${r.path}: ${r.why}` })), holders.map((t) => t.path));
}

/**
 * The worktrees `git worktree list --porcelain` names, each with its branch (`null` for a detached or bare one: a detached HEAD names no pull request,
 * so no test can say whose it is, and it is not read).
 * @param out @returns {{ path: string, branch: string | null }[]}
 */
function worktreesListed(out: string): { path: string; branch: string | null; }[] {
  return out.split(/\n\s*\n/).flatMap((block) => {
    const lines = block.split("\n");
    const path = lines.find((line) => line.startsWith("worktree "))?.slice("worktree ".length);
    if (path === undefined || lines.includes("bare")) return [];
    const ref = lines.find((line) => line.startsWith("branch "))?.slice("branch ".length) ?? null;
    return [{ path, branch: ref === null ? null : ref.replace(/^refs\/heads\//, "") }];
  });
}
