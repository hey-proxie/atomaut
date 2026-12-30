/**
 * The refusals that stop a create or an edit before anything is sent when this working tree, where the Acceptance runs, is not the head of the pull request.
 * The refusals only a create meets (draft, review-only lane, owner) and which other repository it opens in are in `tree-and-author-refusals/`.
 */
import { REPO } from "../project/project-identity.ts";
import type { BranchPullsReader } from "../ticket-mode/pull-opening/stacked-base-check.types.ts";
import { defaultGit, defaultPrHead } from "./git-and-row-reads.ts";
import type { CommandRead } from "./index.types.ts";
import { flagAfter, messageOf } from "./invocation-arguments.ts";
import type { BranchHeadReader, CommitOrWhy, EditTreeDependencies, HeadTreeDependencies, NamedPull, NullableCommandRead, OtherRepositoryHead, OwnPullAsked, PrHead, PrHeadReader, TreeReaders } from "./tree-and-author-refusals.types.ts";

/**
 * How a refusal names the tree's position: an unreadable checkout, a detached HEAD, or the branch.
 * @param branch the branch the tree is on, or null when git could not read it
 */
const treeWhere = (branch: string | null) => (branch === null ? "a checkout git could not read"
  : (branch === "HEAD" ? "a detached HEAD" : `\`${branch}\``));

const EDIT_NOTHING_RAN = "Nothing ran and nothing was sent (#1446).";
const HEAD_NOTHING_RAN = "Nothing ran and nothing was sent (#1344).";
const OTHER_REPO_NOTHING_RAN = "Nothing ran and nothing was sent (agent-org#753).";

/**
 * #1446: `edit N` RUNS THE BODY'S ACCEPTANCE IN THIS WORKING TREE, SO THE TREE MUST BE PR N'S HEAD.
 *
 * The edit half of #1344. `pr-open edit 1454 --body-file b.md` from a tree on another branch printed
 * `ACCEPTANCE: RAN ... -> pass` for commands run against THAT tree, then sent #1454 a body whose Acceptance
 * ran at #1454's head (reproduced 2026-09-13 21:59Z, behind a gh shim, from a worktree at `da9858fb` against a PR
 * at `9d954d13`). `create --head` names its branch in the args; `edit` names only a PR, so its head is READ, from
 * GitHub, through the injected `prHead`.
 *
 * Refuses, naming both sides, when the selector is not a PR number, when PR N's head cannot be read, or when this
 * tree's branch or commit is not that head. The commit compared is the PR's own `head.sha`: GitHub's, not a local
 * remote-tracking ref, so a push this checkout has not fetched reads as a mismatch, never as a match.
 *
 * @param mode the string
 * @param rest `<pr-number> <gh pr edit args...>`
 * @param [dependencies]
 * @param dependencies.git the function
 * @param dependencies.prHead `edit` names only a PR, so its head is READ, from GitHub, through the injected `prHead`.
 * @param dependencies.branchPulls reads this tree's branch's pull requests, asked only when the head is another branch's (HEY-593).
 * @returns the refusal, or null when the tree under test is PR N's head
 */
export function editTreeRefusal(mode: string, rest: string[], { git = defaultGit, prHead = defaultPrHead, branchPulls }: EditTreeDependencies = {}): string | null {
  if (mode !== "edit") return null;
  const selector = rest[0] ?? "";
  if (!/^\d+$/.test(selector)) return `pr-open: REFUSED -- \`edit\` takes the PR NUMBER first (got \`${selector}\`), so it can read that PR's `
    + `head and check this tree is it. ${EDIT_NOTHING_RAN}`;
  const repository = flagAfter(rest, "--repo") ?? REPO;
  const head = readPrHead(prHead, repository, selector);
  if (head === null) return `pr-open: REFUSED -- could not read PR #${selector}'s head from ${repository}, so this tree cannot be checked `
    + `against the head its Acceptance would test. ${EDIT_NOTHING_RAN}`;
  return treeMatchesEditHead({ head, repository, selector }, { git, branchPulls });
}

function treeMatchesEditHead({ head, repository, selector }: NamedPull, { git, branchPulls }: TreeReaders): string | null {
  const branch = readOrNull(git, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const local = readOrNull(git, ["rev-parse", "HEAD"]);
  if (branch === head.ref && local === head.oid) return null;
  return `pr-open: REFUSED -- PR #${selector}'s head is \`${head.ref}\` at \`${head.oid}\`, but this working tree is on `
    + `${treeWhere(branch)} at \`${local ?? "(unreadable)"}\`. The Acceptance runs in this tree, so it would report a pass for a `
    + `head it never tested. Run pr-open from a worktree on \`${head.ref}\` at that commit. `
    + `${ownPullSentence({ branch, head, repository }, branchPulls)}${EDIT_NOTHING_RAN}`;
}

/**
 * The sentence that names this branch's own pull request, when the number is another branch's (HEY-593). `branch` is the tree's, `head` the named
 * pull request's, `repository` the one both are asked in, and `branchPulls` reads a branch's pull requests. Empty for the right branch at another
 * commit, and for a tree on no branch. A read that fails is said, and the edit is refused all the same.
 */
function ownPullSentence({ branch, head, repository }: OwnPullAsked, branchPulls?: BranchPullsReader): string {
  const isOwnUnasked = branch === null || ["HEAD", head.ref].includes(branch);
  return !branchPulls || isOwnUnasked ? "" : readOwnPullSentence(branchPulls, repository, branch);
}

/** What `branchPulls` says of the open pull request of `branch` in `repository`. */
function readOwnPullSentence(branchPulls: BranchPullsReader, repository: string, branch: string): string {
  try {
    const own = branchPulls(repository, branch).find((pull) => pull.state === "OPEN");
    return own === undefined ? `\`${branch}\` has no open pull request in ${repository}. `
      : `\`${branch}\`'s own pull request in ${repository} is #${own.number}: run \`pr:open edit ${own.number}\`. `;
  } catch (error) {
    return `\`${branch}\`'s own pull request in ${repository} could not be read (${messageOf(error).split("\n", 1)[0]}). `;
  }
}

function readOrNull(git: CommandRead, arguments_: string[]): string | null {
  try {
    return git(arguments_) || null;
  } catch {
    return null;
  }
}

/**
 * PR N's head through `prHead`, or null when the read throws or answers without both a ref and a commit -- a
 * failed read is never a head this tree could match.
 * @param prHead reads a pull request's head
 * @param repository the repository the pull request is in
 * @param number the pull request's number
 */
function readPrHead(prHead: PrHeadReader, repository: string, number: string): PrHead | null {
  try {
    const head = prHead(repository, number);
    return head && head.ref && head.oid ? head : null;
  } catch {
    return null;
  }
}

/**
 * #1344: THE ACCEPTANCE RUNS IN THIS WORKING TREE, SO THE TREE MUST BE THE HEAD BEING OPENED.
 *
 * `checkBody` runs each Acceptance command with no `cwd`, in whatever directory `pr-open` was started, and
 * `--head` is read only to arm. So `create --head B` from a tree on another branch printed
 * `ACCEPTANCE: RAN ... -> pass` for a branch it never tested. Measured 2026-09-13 by `orchestrator`: the same
 * command and body gave 51 tests from #1313's worktree and "# tests 43 / # pass 43" from the primary, and #1343
 * was created on the second.
 *
 * Pure over an injected `git`, and it refuses rather than guesses: a checkout on another branch, a detached
 * HEAD, an unreadable ref, or a tree whose HEAD is not `origin/B`'s commit (behind it, or ahead of it with
 * commits GitHub does not have) each name both sides. `null` when there is nothing to compare: `edit`, or a
 * `create` with no `--head`, where `gh` itself opens the checked-out branch.
 *
 * `origin/B` is the local remote-tracking ref, as fresh as the last fetch or push from this checkout; a push
 * made elsewhere since then reads as a mismatch, which refuses, never as a match.
 *
 * When the pull request opens in another repository, that repository's branch is read, since this tree's `origin/<head>` says nothing about it.
 * @param mode the string
 * @param rest the args handed to `gh pr <mode>`
 * @param [dependencies]
 * @param dependencies.git Pure over an injected `git`, and it refuses rather than guesses: a checkout on another branch, a detached HEAD, an unreadable ref, or a tree whose HEAD is not `origin/B`'s commit (behind it, or ahead of it with commits GitHub does not have) each name both sides.
 * @param dependencies.crossRepo the string or literal
 * @param dependencies.branchHead the function
 * @returns the refusal, or null when the tree under test is the head being sent
 */
export function headTreeRefusal(mode: string, rest: string[], { git = defaultGit, crossRepo: crossRepository, branchHead }: HeadTreeDependencies = {}): string | null {
  if (mode !== "create") return null;
  const head = flagAfter(rest, "--head");
  if (head === null) return null;
  const read = (arguments_: string[]) => readOrNull(git, arguments_);
  const branch = read(["rev-parse", "--abbrev-ref", "HEAD"]);
  if (branch !== head) return wrongBranchRefusal(head, read, branch);
  const local = read(["rev-parse", "HEAD"]);
  if (crossRepository !== undefined && branchHead) return otherRepositoryHeadRefusal({ head, repo: crossRepository, local, branchHead });
  return remoteMismatchRefusal(head, local, read(["rev-parse", `refs/remotes/origin/${head}`]));
}

function wrongBranchRefusal(head: string, read: NullableCommandRead, branch: string | null): string {
  const where = whereTreeStands(read, branch);
  return `pr-open: REFUSED -- --head \`${head}\` but this working tree is on ${where}. The Acceptance runs in `
    + `this tree, so it would report a pass for a branch it never tested. Run pr-open from a worktree on `
    + `\`${head}\`. ${HEAD_NOTHING_RAN}`;
}

function remoteMismatchRefusal(head: string, local: string | null, remote: string | null): string | null {
  if (local !== null && local === remote) return null;
  return `pr-open: REFUSED -- this tree is on \`${head}\` at \`${local ?? "(unreadable)"}\`, but \`origin/${head}\` `
    + `is \`${remote ?? "(unreadable -- push the branch first)"}\`. The Acceptance would test a tree that is not `
    + `the head GitHub opens; push or pull until they are the same commit. ${HEAD_NOTHING_RAN}`;
}

/**
 * How the refusal names where the tree stands when it is not the head being opened: an unreadable checkout, a detached
 * HEAD at the commit it is detached at, or the branch's name.
 * @param read the tree's reader, which answers null for a read that fails
 * @param branch the branch `rev-parse --abbrev-ref HEAD` read, or null when git could not read it
 */
function whereTreeStands(read: NullableCommandRead, branch: string | null): string {
  return branch === null ? "a checkout git could not read"
    : (branch === "HEAD" ? `a detached HEAD at \`${read(["rev-parse", "--short", "HEAD"]) ?? "(unknown)"}\``
      : `\`${branch}\``);
}

/**
 * agent-org#753: THE BRANCH OF THE REPOSITORY THE PULL REQUEST OPENS IN, READ FROM THAT REPOSITORY. `origin/<head>` is this tree's own remote, and
 * for a row whose Region is another repository's (a11ign#4889: `atomaut:` paths, branch pushed to a11ign/agent-org) it is "unreadable --
 * push the branch first" whatever was pushed, so the row stalled with finished work. A branch the repository does not hold, one it holds at
 * another commit, and a read that fails each refuse and name the repository; none is read as a match. `null` is "this tree is that head".
 * @param dependencies the branch the pull request opens from, the repository it opens in, the commit the Acceptance runs on, and the branch reader
 * @param dependencies.head the branch the pull request opens from
 * @param dependencies.repo the repository the pull request opens in
 * @param dependencies.local the commit the Acceptance runs on
 * @param dependencies.branchHead the commit `repo` holds `branch` at, or null when it holds none
 */
function otherRepositoryHeadRefusal({ head, repo, local, branchHead }: OtherRepositoryHead): string | null {
  const held = heldBranchOrWhy(branchHead, repo, head);
  if ("why" in held) return `pr-open: REFUSED -- could not read branch \`${head}\` of ${repo} (${held.why}), where this pull request opens, so the tree under `
    + `test cannot be compared with its head. Retry once GitHub answers. ${OTHER_REPO_NOTHING_RAN}`;
  if (held.commit === null) return `pr-open: REFUSED -- ${repo} holds no branch \`${head}\`, and the pull request opens there (the row's Region names ${repo}). `
    + `Push \`${head}\` to ${repo} first. ${OTHER_REPO_NOTHING_RAN}`;
  if (local === null || local !== held.commit) return `pr-open: REFUSED -- this tree is on \`${head}\` at \`${local ?? "(unreadable)"}\`, but ${repo} holds \`${head}\` at \`${held.commit}\`. `
    + `The Acceptance would test a tree that is not the head GitHub opens; push or pull until they are the same commit. ${OTHER_REPO_NOTHING_RAN}`;
  return null;
}

function heldBranchOrWhy(branchHead: BranchHeadReader, repository: string, head: string): CommitOrWhy {
  try {
    return { commit: branchHead(repository, head) };
  } catch (error) {
    return { why: messageOf(error).split("\n", 1)[0] };
  }
}
