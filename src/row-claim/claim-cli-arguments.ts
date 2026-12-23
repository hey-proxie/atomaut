/**
 * Reads the claim command's flags and names the line it prints: the words an operator and a worker read back after a claim.
 */
import { CLAIM_LABEL, STARTED_LABEL } from "../claims/claim-labels.ts";

/**
 * Every flag this command accepts, exported so a test drives the argv its callers build through this real list, not a copy: a flag missing here is refused before any parse.
 */
export const ROW_CLAIM_FLAGS = ["--session", "--row=", "--found=", "--blocked=", "--branch=", "--worktree=",
  "--blocked-by=", "--keep-worktree", "--predecessor-gone", "--answer=", "--adopt=", "--tracker="];

/**
 * The tracker key a command names with `--tracker=<key>`; the empty key, the first tracker, when it names none.
 * @param args the command's arguments
 */
export function trackerKeyOf(args: string[]): string {
  return args.find((a) => a.startsWith("--tracker="))?.slice("--tracker=".length) ?? "";
}

/**
 * Reads the claim's flags from the command's arguments. `--branch`, `--worktree` and `--blocked-by` only mean anything for `claim`: a dispatch precedes any of them existing, so it ignores them rather than refusing.
 * `--adopt` claims that session's existing tree in place, so a respawned released row starts in its work.
 * @param rest the command's arguments after the issue number
 */
export function claimFlags(rest: string[]): { branch?: string; worktree?: string; blockedBy?: string; adoptFlag?: string; } {
  const branchFlag = rest.find((a) => a.startsWith("--branch="));
  const branch = branchFlag?.slice("--branch=".length);
  const worktreeFlag = rest.find((a) => a.startsWith("--worktree="));
  const worktree = worktreeFlag?.slice("--worktree=".length);
  const blockedByFlag = rest.find((a) => a.startsWith("--blocked-by="));
  const blockedBy = blockedByFlag?.slice("--blocked-by=".length);
  const adoptFlag = rest.find((a) => a.startsWith("--adopt="))?.slice("--adopt=".length);
  return { branch, worktree, blockedBy, adoptFlag };
}

/**
 * The one-line summary of a successful dispatch or claim. The branch is spelled `branch <name>`, not `branch:<name>`, because no label is written any more; the old tip of a leftover branch is named so a reader can find what the name held.
 * @param mode whether the row was dispatched or claimed
 * @param taken the row that was taken, and who took it
 * @param taken.issueNumber the row
 * @param taken.mySession the session that took the row
 * @param record the summary's fields
 * @param record.branch the branch the claim records
 * @param record.worktree the worktree the claim records
 * @param record.adopt the session whose tree was adopted
 * @param record.replacedTip the old tip of a leftover branch the name was recreated over
 * @param record.install what installing the new tree's lockfile came to, said after the worktree so the first failing command is not a mystery
 * @param record.key the tracker key, when the row is in a tracker that is not the first
 */
export function claimLineFor(mode: "dispatch" | "claim", { issueNumber, mySession }: Readonly<{ issueNumber: number; mySession: string }>, { branch, worktree, adopt, replacedTip, install, key = "" }: { branch?: string; worktree?: string; adopt?: string; replacedTip?: string; install?: string; key?: string; }): string {
  const label = mode === "dispatch" ? "DISPATCHED" : "STARTED";
  const startedSuffix = mode === "claim" ? ` / ${STARTED_LABEL}` : "";
  const branchSuffix = mode === "claim" && branch ? ` / branch ${branch}` : "";
  const worktreeSuffix = mode === "claim" && worktree ? ` / worktree ${worktree}${adopt ? ` (ADOPTED from ${adopt}, work kept)` : ""}` : "";
  const replacedSuffix = replacedTip ? ` (recreated over a leftover branch merged into origin/main, old tip ${replacedTip})` : "";
  const installSuffix = mode === "claim" && install ? ` / ${install}` : "";
  return `${label} -- ${key}#${issueNumber} is now ${CLAIM_LABEL} / session:${mySession}`
    + `${startedSuffix}${branchSuffix}${worktreeSuffix}${replacedSuffix}${installSuffix}`;
}
