/**
 * Reads the git state of a row's branch and worktree, so a claim can tell whether it may take them or must refuse, and what remedy the refusal names.
 */
import { existsSync } from "node:fs";
import { LS_REMOTE_ARGS, branchesForRow } from "./row-branch-rule.ts";
import { worktreeOwner, OWNER_FILE } from "../worktree/worktree-owner.ts";
import { defaultRun, WORKTREE_CAP } from "./claim-runners-and-vocabulary.ts";
import { fetchClaimComments, claimRecordFrom, claimRecordSession, claimedBranchesOf } from "./claim-record-reading.ts";

/**
 * #665: Is `worktreePath` clean (no uncommitted changes)? `{ clean: false }` names every dirty path --
 * the issue's own stated acceptance: "A dirty worktree is refused by name, listing the files." A path
 * that no longer exists (already removed by hand, or never created) reads as CLEAN: nothing there can be
 * lost, and refusing to release a claim over a directory that is already gone would be the housekeeping
 * failure this row exists to fix, one layer over.
 * @param worktreePath the string
 * @param [deps]
 * @param deps.run the run
 * @returns
 */
export function worktreeStatus(worktreePath: string, { run = defaultRun }: { run?: typeof defaultRun; } = {}): { clean: true; } | { clean: false; files: string[]; } {
  if (!existsSync(worktreePath)) return { clean: true };
  const out = run("git", ["-C", worktreePath, "status", "--porcelain"]);
  const files = out.split("\n").filter(Boolean);
  return files.length === 0 ? { clean: true } : { clean: false, files };
}

/**
 * How the claim takes its branch, asked again after the fetch because the fetch is what moves `origin/main`. `worktreeTargetReason` has already let the name through, and this says which of three ways it goes:
 *   - `new`: no such local branch, so `-b` makes it from `origin/main`;
 *   - `replaced`: a leftover that holds nothing (merged into `origin/main`, held by no tree), so `-B` recreates the name; the tip is returned, and it must be an ancestor of `origin/main`, or the recreate would be the loss the refusal exists to prevent;
 *   - `adopted`: this row's own unmerged work (see `isOwnRowBranch`), checked out as it is, its commits kept.
 * Anything else throws before any write: recreating or adopting a name nobody can account for is the loss the refusal exists to prevent.
 * @param branch the branch the claim names
 * @param issueNumber the row
 * @param run the function that runs commands
 */
export function branchTaking(branch: string, issueNumber: number, run: typeof defaultRun): { how: "new"; } | { how: "replaced"; tip: string; } | { how: "adopted"; } {
  const tip = localBranchTip(branch, run);
  if (tip === null) return { how: "new" };
  const reading = localBranchReading(branch, run);
  if (reading.exists && reading.free) return { how: "replaced", tip };
  const isAdoptable = reading.exists && !reading.free && !reading.held && isOwnRowBranch(branch, issueNumber, run);
  if (isAdoptable) return { how: "adopted" };
  throw new Error(`row-claim: --branch=${branch} exists locally and is not free to recreate after the fetch: `
    + `${reading.exists ? reading.why : "it vanished"}. Nothing was written.`);
}

/**
 * Is the existing local `branch` this row's own work, to be adopted in place rather than refused? Yes when an earlier claim record of the row names it, or when its trailing number is this row's and origin holds it.
 * A claim record that cannot be read is "no": the owner is unknown, so the refusal stands.
 * @param branch the local branch
 * @param issueNumber the row
 * @param run the function that runs commands
 */
export function isOwnRowBranch(branch: string, issueNumber: number, run: typeof defaultRun): boolean {
  try {
    if (claimedBranchesOf(fetchClaimComments(issueNumber)).includes(branch)) return true;
    return rowNumberOfBranch(branch) === issueNumber
      && gitRefExists(["ls-remote", "--exit-code", "--heads", "origin", branch], { absentStatus: 2, what: `branch ${branch} on origin` }, run);
  } catch {
    return false;
  }
}

/**
 * The row a branch name is for: its trailing `-<n>`, where the standard `agent/<slug>-<repo>-<n>` form ends.
 * @param branch the branch name
 * @returns the row number, or `null` when the name carries none
 */
export function rowNumberOfBranch(branch: string): number | null {
  const match = /-(\d+)$/.exec(branch);
  return match ? Number(match[1]) : null;
}

/**
 * `git` answering "no such ref" (`absentStatus`) is false, and a zero exit is true. Any other failure throws, because "could not ask" is not "absent", and creating a branch on a guess is how the incident started.
 * @param args the git arguments
 * @param asked how the answer is read
 * @param asked.absentStatus the exit status that means the ref is absent
 * @param asked.what what is being asked about, for the message
 * @param run the function that runs commands
 * @returns whether the ref exists
 */
export function gitRefExists(args: string[], { absentStatus, what }: { absentStatus: number; what: string; }, run: typeof defaultRun): boolean {
  try {
    run("git", args);
    return true;
  } catch (cause) {
    if (exitStatusOf(cause) === absentStatus) return false;
    throw new Error(`row-claim: could not ask git whether ${what} exists -- refusing to create it on a guess. `
      + `${(cause as Error).message}`, { cause });
  }
}

/**
 * The exit status a failed command carries, or `null` when it carries none.
 * @param error the thrown error
 */
export function exitStatusOf(error: unknown): number | null {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : null;
}

/**
 * The tip of `refs/heads/<branch>`, or `null` when there is no such branch. Any other failure throws: creating a branch on a guess is how the incident started.
 * @param branch the local branch
 * @param run the function that runs commands
 * @returns the tip commit, or `null`
 */
export function localBranchTip(branch: string, run: typeof defaultRun): string | null {
  try {
    return String(run("git", ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`])).trim();
  } catch (cause) {
    if (exitStatusOf(cause) === 1) return null;
    throw new Error(`row-claim: could not ask git whether branch ${branch} locally exists -- refusing to create it on a guess. `
      + `${(cause as Error).message}`, { cause });
  }
}

/**
 * What a local branch of the claim's name holds, so that a leftover holding nothing is not a collision. A multi-slice row leaves its first slice's branch behind after its pull request merges, and the next claim for the row derives the same name.
 * The test is the loss the refusal guards against: the tip must be an ancestor of `origin/main`, so recreating the name loses no commit, and no worktree may hold the branch. Any reading that is not free refuses, and one git cannot answer is never free.
 * `origin/main` is the ref as this clone last fetched it, so a stale one refuses a branch that is in fact merged and never frees one that is not.
 * @param branch the local branch
 * @param run the function that runs commands
 */
export function localBranchReading(branch: string, run: typeof defaultRun): { exists: false; } | { exists: true; free: true; tip: string; } | { exists: true; free: false; held: boolean; why: string; } {
  const tip = localBranchTip(branch, run);
  if (tip === null) return { exists: false };
  const holder = worktreeHolding(branch, run);
  const merged = mergedIntoMain(branch, run);
  const standing = merged.merged ? "merged into origin/main" : merged.why;
  if (holder.held) return { exists: true, free: false, held: true, why: `${standing}, and held by the worktree ${holder.path ?? holder.why}` };
  if (!merged.merged) return { exists: true, free: false, held: false, why: standing };
  return { exists: true, free: true, tip };
}

/**
 * Is the tip of the local `branch` an ancestor of `origin/main`? A "no" counts the commits it is ahead by; a git failure is its own answer, never a yes.
 * @param branch the local branch
 * @param run the function that runs commands
 */
export function mergedIntoMain(branch: string, run: typeof defaultRun): MergeReading {
  return ancestorReading(branch, run) ?? aheadReading(branch, run);
}

type MergeReading = { merged: true; } | { merged: false; why: string; };

function ancestorReading(branch: string, run: typeof defaultRun): MergeReading | null {
  try {
    run("git", ["merge-base", "--is-ancestor", `refs/heads/${branch}`, "origin/main"]);
    return { merged: true };
  } catch (cause) {
    if (exitStatusOf(cause) === 1) return null;
    return { merged: false, why: `NOT known to be merged into origin/main (git could not say: ${(cause as Error).message.split("\n")[0]})` };
  }
}

function aheadReading(branch: string, run: typeof defaultRun): MergeReading {
  try {
    const ahead = String(run("git", ["rev-list", "--count", `origin/main..refs/heads/${branch}`])).trim();
    return { merged: false, why: `NOT merged into origin/main, ${ahead} commit(s) ahead` };
  } catch {
    return { merged: false, why: "NOT merged into origin/main (the commits ahead could not be counted)" };
  }
}

/**
 * The worktree whose HEAD is `refs/heads/<branch>` (`git worktree list --porcelain`, the main one included). A listing git cannot give is `held` with no path, never "not held".
 * @param branch the local branch
 * @param run the function that runs commands
 */
export function worktreeHolding(branch: string, run: typeof defaultRun): Holding {
  const listed = holderListing(run);
  if ("why" in listed) return { held: true, why: listed.why };
  return holderIn(listed.listing, branch);
}

type Holding = { held: false; } | { held: true; path?: string; why: string; };

function holderListing(run: typeof defaultRun): { listing: string; } | { why: string; } {
  try {
    return { listing: String(run("git", ["worktree", "list", "--porcelain"])) };
  } catch (cause) {
    return { why: `(git could not list the worktrees: ${(cause as Error).message.split("\n")[0]})` };
  }
}

function holderIn(listing: string, branch: string): Holding {
  for (const entry of listing.split(/\n\n+/)) {
    const lines = entry.split("\n");
    if (lines.includes(`branch refs/heads/${branch}`)) return holderOf(lines);
  }
  return { held: false };
}

function holderOf(lines: string[]): Holding {
  const path = lines.find((line) => line.startsWith("worktree "))?.slice("worktree ".length);
  return { held: true, path, why: "(a worktree)" };
}

/**
 * The refusal, before any write, when the target path exists, or the target branch exists locally or on origin. Each of the three names its owner where one is recorded: the path's owner stamp and the branch's claim record.
 * The fourth check is asked of the row rather than of the name the claimer typed, and names no owner, so that it spends no GraphQL: an owner read here would spend the pool whose exhaustion is the case this guard exists for.
 * A row's own unmerged branch is adopted in place and returns before the origin checks would refuse it; a tree standing on the branch is still a refusal, since two trees would share one branch.
 * @param target the claim's target
 * @param target.branch the branch the claim names
 * @param target.worktree the path the claim names
 * @param target.issueNumber the row
 * @param target.adopt the session whose existing tree this claim takes in place, when one
 * @param target.mySession the claimant, so a refusal over its own tree can say which cleanliness reading failed
 * @param deps the reads it makes
 * @param deps.run the function that runs commands
 * @param deps.exists whether a path exists
 * @param deps.owner the session stamped on a worktree, when one is
 * @returns the refusal, or null to go ahead
 */
export function worktreeTargetReason({ branch, worktree, issueNumber, adopt, mySession }: { branch: string; worktree: string; issueNumber: number; adopt?: string; mySession?: string; }, { run = defaultRun, exists = existsSync, owner = worktreeOwner }: { run?: typeof defaultRun; exists?: (path: string) => boolean; owner?: (worktree: string) => string | null; } = {}): string | null {
  if (adopt !== undefined) return adoptionReason({ branch, worktree, adopt }, { run, exists, owner });
  if (exists(worktree)) return existingTreeReason({ worktree, branch, who: owner(worktree), mySession }, run);
  const local = localBranchReading(branch, run);
  if (local.exists && !local.free) return takenLocalBranchReason({ branch, issueNumber, local }, run);
  return originBranchReason(branch, issueNumber, run);
}

function existingTreeReason(tree: { worktree: string; branch: string; who: string | null; mySession?: string; }, run: typeof defaultRun): string {
  const { worktree, who } = tree;
  return `--worktree=${worktree} ALREADY EXISTS, ${who ? `stamped by \`${who}\`` : "UNSTAMPED (nobody recorded an owner, which is not the same as free)"}. `
    + "Refusing before any write: a claim that went on would act inside a tree it did not create."
    + ownTreeRemedy(tree, run);
}

function takenLocalBranchReason({ branch, issueNumber, local }: { branch: string; issueNumber: number; local: { held: boolean; why: string; }; }, run: typeof defaultRun): string | null {
  if (!local.held && isOwnRowBranch(branch, issueNumber, run)) return null;
  return `--branch=${branch} ALREADY EXISTS locally (${branchOwnerText(branch)}), ${local.why}. Refusing before any write.`
    + (local.held ? "" : localBranchRemedy(branch, issueNumber));
}

function originBranchReason(branch: string, issueNumber: number, run: typeof defaultRun): string | null {
  if (gitRefExists(["ls-remote", "--exit-code", "--heads", "origin", branch], { absentStatus: 2, what: `branch ${branch} on origin` }, run)) {
    return `--branch=${branch} ALREADY EXISTS on origin (${branchOwnerText(branch)}). Refusing before any write.`;
  }
  const rowBranches = rowBranchesOnOrigin(issueNumber, run);
  if (rowBranches.length > 0) return rowBranchRefusal(issueNumber, rowBranches);
  return null;
}

/**
 * The refusal for a row whose work may already be on `origin` under a branch nobody here named. It must be followable, and "claim it again with `--branch=<that branch>`" is not, since the check would refuse that too; so it names the real exits, including one for a trailing number that is a coincidence.
 * It names no owner and reads no claim record, because reading one would spend the GraphQL pool in the outage this guard exists for: a stale row means that pool is gone. `git log origin/<branch>` says whose work it is without spending anything.
 * @param issueNumber the row
 * @param found the row's branches on origin, with their heads
 */
export function rowBranchRefusal(issueNumber: number, found: { branch: string; head: string; }[]): string {
  const named = found.map(({ branch, head }) => `\`${branch}\` at ${head}`).join("; ");
  return `origin ALREADY HOLDS ${found.length === 1 ? "a branch" : `${found.length} branches`} for row #${issueNumber}: `
    + `${named}. Refusing before any write: this row's work may already be pushed, and the board cannot show it -- `
    + "opening the PR that would is the one act that spends GraphQL, so a row goes stale precisely when the pool is "
    + "gone (#2014). This refusal therefore reads no claim record and asks no API; what to do next, after reading the "
    + rowBranchNextSteps(issueNumber, found[0].branch);
}

function rowBranchNextSteps(issueNumber: number, branch: string): string {
  return `work with \`git fetch origin && git log origin/${branch}\` and `
    + `\`git diff origin/main...origin/${branch}\`: `
    + "if it is YOUR OWN earlier work, finish it on that branch and open its PR -- you do not need a fresh claim; "
    + "if it is another session's, leave this row alone, say on the row that the branch exists, and take another row; "
    + `if its trailing -${issueNumber} is a coincidence rather than this row's work, delete that branch on origin and `
    + "claim again.";
}

/**
 * Every branch `origin` holds whose name ends `-<issueNumber>`, whatever the claimer chose to call theirs. `ls-remote` spends no GraphQL, which is the point: the board goes stale exactly when the pool is exhausted and no pull request could be opened, so a detector that spent the pool would be blind in that same outage.
 * The gate reads the same listing under a different failure policy, deliberately, so this function keeps its own: a listing that fails throws, since "could not ask origin" is not "the row has no branch".
 * @param issueNumber the row
 * @param run the function that runs commands
 */
export function rowBranchesOnOrigin(issueNumber: number, run: typeof defaultRun): { branch: string; head: string; }[] {
  return branchesForRow(originListing(issueNumber, run), issueNumber);
}

function originListing(issueNumber: number, run: typeof defaultRun): string {
  try {
    return run("git", [...LS_REMOTE_ARGS]);
  } catch (cause) {
    throw new Error(`row-claim: could not ask origin which branches it holds for row #${issueNumber} -- refusing to `
      + `claim on a guess. ${(cause as Error).message}`, { cause });
  }
}

/**
 * Who a branch belongs to, as far as the tracker records: the claim record of the row its trailing number names.
 * A read that fails says so; it is never turned into an owner or into "nobody".
 * @param branch the branch whose owner is asked for
 */
export function branchOwnerText(branch: string): string {
  const row = rowNumberOfBranch(branch);
  if (row === null) return "its name carries no row number, so there is no claim record to name an owner";
  return recordedOwnerText(branch, row);
}

function recordedOwnerText(branch: string, row: number): string {
  try {
    return claimRecordOwnerText(branch, row);
  } catch (cause) {
    return `row #${row}'s claim record could not be read: ${(cause as Error).message}`;
  }
}

function claimRecordOwnerText(branch: string, row: number): string {
  const comments = fetchClaimComments(row);
  const session = claimRecordSession(comments);
  if (claimRecordFrom(comments).branch === branch && session) return `row #${row}'s claim record names \`${session}\``;
  return `row #${row}'s newest claim record does not name this branch`;
}

/**
 * The remedy that works for an existing local branch this row does not own. A branch carrying this row's number that origin does not hold is pushed, and a pushed one is adopted; any other is another row's work, which that row keeps or which is deleted if nothing on it is wanted.
 * @param branch the local branch
 * @param issueNumber the row
 * @returns the remedy line
 */
export function localBranchRemedy(branch: string, issueNumber: number): string {
  if (rowNumberOfBranch(branch) === issueNumber) {
    return ` Its trailing -${issueNumber} is this row's and origin does not hold it: push it (\`git push origin ${branch}\`) and claim again, `
      + `and it is adopted as this row's own work. If the number is a coincidence, delete it (\`git branch -D ${branch}\`) and claim again.`;
  }
  return " Its name is not this row's and no claim record of this row names it: leave it to the row it belongs to, or, if nothing on it is "
    + `wanted, delete it (\`git branch -D ${branch}\`) and claim again.`;
}

/**
 * The one case in which a claim may go on inside a tree it did not create: `--adopt=<session>` names the session that made it, which a stalled holder's kept worktree requires, since the next instance for the row starts in it.
 * The exception is narrow: the named session must be the one the stamp names, so a tree stamped by anybody else, or by nobody, is still refused; and the tree must already be on the branch the claim records, so it cannot be pointed at a different one.
 * @param given the claim's flags
 * @param given.branch the branch the claim names
 * @param given.worktree the tree the claim names
 * @param given.adopt the session whose tree is adopted
 * @param deps the reads it makes
 * @param deps.run the function that runs commands
 * @param deps.exists whether a path exists
 * @param deps.owner the session stamped on a worktree, when one is
 * @returns the refusal, or null to go ahead
 */
export function adoptionReason({ branch, worktree, adopt }: { branch: string; worktree: string; adopt: string; }, { run, exists, owner }: { run: typeof defaultRun; exists: (path: string) => boolean; owner: (worktree: string) => string | null; }): string | null {
  if (!exists(worktree)) {
    return `--adopt=${adopt} names ${worktree}, which does not exist -- there is nothing to adopt. Refusing before any write.`;
  }
  const who = owner(worktree);
  if (who !== adopt) return wrongStampReason({ worktree, adopt, who });
  return wrongHeadReason({ worktree, branch }, run);
}

function wrongStampReason({ worktree, adopt, who }: { worktree: string; adopt: string; who: string | null; }): string {
  return `--worktree=${worktree} is ${who ? `stamped by \`${who}\`, not \`${adopt}\`` : "UNSTAMPED (nobody recorded an owner)"}. `
    + "Refusing before any write (#1432): only the tree of the session --adopt names may be claimed in place.";
}

function wrongHeadReason({ worktree, branch }: { worktree: string; branch: string; }, run: typeof defaultRun): string | null {
  const head = headBranchOf(worktree, run);
  if (head === branch) return null;
  return `--worktree=${worktree} is on ${head === null ? "no branch (detached)" : `\`${head}\``}, not --branch=${branch}. `
    + "Refusing before any write: an adopted tree keeps the branch its work is on.";
}

/**
 * The branch checked out in a worktree, or `null` when it is detached or cannot be read.
 * @param worktree the directory to read
 * @param run the function that runs commands
 * @returns the branch checked out there, `null` when detached or unreadable
 */
export function headBranchOf(worktree: string, run: typeof defaultRun): string | null {
  try {
    return String(run("git", ["-C", worktree, "symbolic-ref", "--short", "HEAD"])).trim() || null;
  } catch {
    return null;
  }
}

/**
 * The sentence a refusal over the claimant's own tree ends with: which cleanliness reading failed, and the two exits. It is empty for anyone else's tree, since the reading is the claimant's to act on only where the tree is theirs.
 * @param given the tree and the claimant
 * @param given.worktree the tree
 * @param given.branch the branch the claim names
 * @param given.who the session stamped on the tree, when one is
 * @param given.mySession the claimant
 * @param run the function that runs commands
 */
export function ownTreeRemedy({ worktree, branch, who, mySession }: { worktree: string; branch: string; who: string | null; mySession?: string; }, run: typeof defaultRun): string {
  if (!mySession || who !== mySession) return "";
  const reading = worktreeCleanliness({ worktree, branch }, { run });
  if (reading.clean) return " The tree is the claimant's own and reads clean, so it is adopted without a flag; this refusal is for another reason.";
  return ` It is YOUR OWN tree and is not adopted automatically, because ${reading.why}. Push or discard that work, or re-run with `
    + `--adopt=${mySession} to take the tree and its work in place.`;
}

/**
 * Is this tree provably losing nothing if a claim goes on inside it? Four readings each name a way work could be lost: a tracked file modified or staged, an untracked file, HEAD ahead of `origin/main`, and the claim branch's tip not an ancestor of `origin/main`. The last differs from the third when HEAD is detached elsewhere while the branch holds commits, which a HEAD-only reading calls clean.
 * The first reading that fails is named. Gitignored files are not read, which is safe here only because an adoption deletes nothing; the owner stamp is not work, though a tree cut before it was gitignored would otherwise read dirty.
 * A reading git cannot answer is not clean: "could not ask" is never "clean".
 * @param given the tree and the branch it is judged on
 * @param given.worktree the tree
 * @param given.branch the claim branch, else the one checked out there
 * @param deps the reads it makes
 * @param deps.run the function that runs commands
 */
export function worktreeCleanliness({ worktree, branch }: { worktree: string; branch?: string; }, { run = defaultRun }: { run?: typeof defaultRun; } = {}): Cleanliness {
  try {
    const why = uncleanReason({ worktree, branch }, run);
    return why === null ? { clean: true } : { clean: false, why };
  } catch (cause) {
    return { clean: false, why: `git could not answer (${(cause as Error).message.split("\n")[0]}), and "could not ask" is not "clean"` };
  }
}

type Cleanliness = { clean: true; } | { clean: false; why: string; };

function uncleanReason({ worktree, branch }: { worktree: string; branch?: string; }, run: typeof defaultRun): string | null {
  const git = (...args: string[]) => String(run("git", ["-C", worktree, ...args]));
  return uncommittedReason(git("status", "--porcelain")) ?? unpushedReason({ worktree, branch }, { git, run });
}

function uncommittedReason(status: string): string | null {
  const lines = status.split("\n").filter(Boolean);
  const untracked = lines.filter((line) => line.startsWith("??") && line !== `?? ${OWNER_FILE}`);
  const tracked = lines.filter((line) => !line.startsWith("??"));
  if (tracked.length > 0) return `it has uncommitted changes to tracked files (${tracked.slice(0, 5).join("; ")})`;
  if (untracked.length > 0) return `it has untracked files (${untracked.slice(0, 5).join("; ")})`;
  return null;
}

function unpushedReason({ worktree, branch }: { worktree: string; branch?: string; }, { git, run }: { git: (...args: string[]) => string; run: typeof defaultRun; }): string | null {
  const ahead = Number(git("rev-list", "--count", "origin/main..HEAD").trim());
  if (ahead > 0) return `HEAD is ${ahead} commit(s) ahead of origin/main`;
  const tip = branch ?? headBranchOf(worktree, run);
  if (tip !== null && branchTipIsUnpushed(worktree, tip, run)) {
    return `branch \`${tip}\`'s tip is not an ancestor of origin/main (unpushed commits)`;
  }
  return null;
}

/**
 * True when the local branch exists and its tip is not an ancestor of `origin/main`. A branch that does not exist has no tip to lose, since exit 1 of both reads is "no"; any other failure throws, because "could not ask" is not "absent".
 * @param worktree the worktree the branch is read in
 * @param branch the local branch
 * @param run the function that runs commands
 */
export function branchTipIsUnpushed(worktree: string, branch: string, run: typeof defaultRun): boolean {
  const ref = `refs/heads/${branch}`;
  if (!gitRefExists(["-C", worktree, "rev-parse", "--verify", "--quiet", ref], { absentStatus: 1, what: `branch ${branch} in ${worktree}` }, run)) return false;
  return !isAncestorOfMain(worktree, ref, run);
}

function isAncestorOfMain(worktree: string, ref: string, run: typeof defaultRun): boolean {
  try {
    run("git", ["-C", worktree, "merge-base", "--is-ancestor", ref, "origin/main"]);
    return true;
  } catch (cause) {
    if (exitStatusOf(cause) === 1) return false;
    throw cause;
  }
}

/**
 * The live worktree count of the checkout `run` is in, the main one included: one `worktree` line per entry of `git worktree list --porcelain`. A listing git cannot give throws, since a count that cannot be read is not a count under the cap.
 * @param run the function that runs commands
 */
export function liveWorktreeCount(run: typeof defaultRun): number {
  return listingToCount(run).split("\n").filter((line) => line.startsWith("worktree ")).length;
}

function listingToCount(run: typeof defaultRun): string {
  try {
    return String(run("git", ["worktree", "list", "--porcelain"]));
  } catch (cause) {
    throw new Error(`row-claim: could not count the live worktrees -- refusing to create one on a guess. ${(cause as Error).message}`, { cause });
  }
}

/**
 * The refusal at the cap, before any write. It names the count and the prune, since a claim creates a worktree and only the prune brings the count down.
 * @param live the live worktree count
 */
export function worktreeCapReason(live: number): string {
  return `this checkout holds ${live} live worktrees, at or over the cap of ${WORKTREE_CAP} (agent-org#1036). Refusing before any write: `
    + "a claim creates a worktree, and the count falls only when the prune removes some. Run the prune "
    + "(`pnpm run worktrees:prune -- --apply`, the form the hourly unit runs), then claim again.";
}
