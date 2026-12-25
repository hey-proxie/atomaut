/**
 * The refusals that stop a create or an edit before anything is sent when the tree, its branch, the draft, the review-only lane or the owner does not match the pull request.
 */
import { messageOf, flagAfter } from "./invocation-arguments.ts";
import { defaultPrHead, defaultGit, defaultLogin, localDiffReading } from "./git-and-row-reads.ts";
import { repositoryOfEntry, rowBodyOrWhy, remoteSlugOf } from "./region-and-claim-checks.ts";
import type { ClosesReference } from "../acceptance-commands/command-classes-and-declarations.ts";
import { closesReferences, extractClosesDeclaration } from "../acceptance-commands/acceptance-report-and-closure.ts";
import { declaredRegionFiles } from "../specs/region-paths.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import { REPO } from "../project/project-identity.ts";
import { SESSION_PREFIX } from "../project/project-vocabulary.ts";
import { INTERACTIVE_SESSION } from "../worktree/worktree-owner.ts";
import { isLiveSession } from "../pulls/arm-pr.ts";
import { laneAuthorshipRefusal, loadLanes, reviewOnlyPathsIn } from "../ownership/lane-ownership.ts";

/**
 * How a refusal names the tree's position: an unreadable checkout, a detached HEAD, or the branch.
 * @param branch the branch the tree is on, or null when git could not read it
 */
const treeWhere = (branch: string | null) => (branch === null ? "a checkout git could not read"
  : branch === "HEAD" ? "a detached HEAD" : `\`${branch}\``);

const EDIT_NOTHING_RAN = "Nothing ran and nothing was sent (#1446).";
const HEAD_NOTHING_RAN = "Nothing ran and nothing was sent (#1344).";
const OTHER_REPO_NOTHING_RAN = "Nothing ran and nothing was sent (agent-org#753).";

type EditTreeDeps = { git?: (args: string[]) => string; prHead?: (repo: string, number: string) => { ref: string; oid: string; } | null; };

type AuthorshipDeps = { git?: (args: string[]) => string; login?: () => string; lanes?: { lanes: import("../ownership/lane-ownership.types.ts").Lane[]; } | null; };

type OtherRepositoryDeps = {
  mode: string; rest: string[]; body: string; git?: (args: string[]) => string; rowBody?: (number: number, repo?: string) => string;
  rootFiles?: Set<string>; code?: readonly { key: string; repo: string; }[]; branchHead?: (repo: string, branch: string) => string | null;
};

type HeadTreeDeps = { git?: (args: string[]) => string; crossRepo?: string | null; branchHead?: (repo: string, branch: string) => string | null; };

/**
 * a11ign#5036: A DRAFT IS OPENED ONLY WITH A REASON, IN THE BODY. An approved draft is a wait with no purpose: `auto-arm.yml` ignored drafts,
 * so a draft sat until a worker turn marked it ready (19-34 minutes on 10-10 night), and #4968 made READY the default without stopping a worker
 * passing `--draft` itself ("I opened it as a draft because it is control-plane product code"; a11ign#5035, agent-org#949, control#51-#54 were
 * open drafts at 12:40Z on 10-11). The reviewer and the merge queue are the gate, so "this is product code" is not a reason to wait. A real
 * "not now" costs one line, `Draft-because: <reason>` (for example `work in progress, do not review`), which the reviewer then reads.
 * A body-line and never an override flag: it is a declaration a reader can argue with, like `Closes: none -- <reason>`. Pure; `create`
 * only, because `gh pr edit` has no `--draft`. `null` is "go on".
 * @param mode the operation, `create` or `edit`
 * @param rest the args handed to `gh pr <mode>`
 * @param body the pull request body
 */
export function draftRefusal(mode: string, rest: string[], body: string): string | null {
  if (mode !== "create" || !rest.includes("--draft")) return null;
  if (/^Draft-because:[ \t]*\S/m.test(body)) return null;
  return "pr-open: REFUSED -- `--draft` without a reason. An approved draft is a wait with no purpose, and the reviewer and the merge queue are "
    + "the gate, so open it READY (drop `--draft`). If it genuinely must not be reviewed yet, add a line to the body: "
    + "`Draft-because: <reason>`, for example `Draft-because: work in progress, do not review`. Nothing was sent (a11ign#5036).";
}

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
 * @param [deps]
 * @param deps.git the function
 * @param deps.prHead `edit` names only a PR, so its head is READ, from GitHub, through the injected `prHead`.
 * @returns the refusal, or null when the tree under test is PR N's head
 */
export function editTreeRefusal(mode: string, rest: string[], { git = defaultGit, prHead = defaultPrHead }: EditTreeDeps = {}): string | null {
  if (mode !== "edit") return null;
  const selector = rest[0] ?? "";
  if (!/^\d+$/.test(selector)) return `pr-open: REFUSED -- \`edit\` takes the PR NUMBER first (got \`${selector}\`), so it can read that PR's `
    + `head and check this tree is it. ${EDIT_NOTHING_RAN}`;
  const repo = flagAfter(rest, "--repo") ?? REPO;
  const head = readPrHead(prHead, repo, selector);
  if (head === null) return `pr-open: REFUSED -- could not read PR #${selector}'s head from ${repo}, so this tree cannot be checked `
    + `against the head its Acceptance would test. ${EDIT_NOTHING_RAN}`;
  return treeMatchesEditHead(head, selector, git);
}

function treeMatchesEditHead(head: { ref: string; oid: string; }, selector: string, git: (args: string[]) => string): string | null {
  const branch = readOrNull(git, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const local = readOrNull(git, ["rev-parse", "HEAD"]);
  if (branch === head.ref && local === head.oid) return null;
  return `pr-open: REFUSED -- PR #${selector}'s head is \`${head.ref}\` at \`${head.oid}\`, but this working tree is on `
    + `${treeWhere(branch)} at \`${local ?? "(unreadable)"}\`. The Acceptance runs in this tree, so it would report a pass for a `
    + `head it never tested. Run pr-open from a worktree on \`${head.ref}\` at that commit. ${EDIT_NOTHING_RAN}`;
}

function readOrNull(git: (args: string[]) => string, args: string[]): string | null {
  try {
    return git(args) || null;
  } catch {
    return null;
  }
}

/**
 * PR N's head through `prHead`, or null when the read throws or answers without both a ref and a commit -- a
 * failed read is never a head this tree could match.
 * @param prHead reads a pull request's head
 * @param repo the repository the pull request is in
 * @param number the pull request's number
 */
function readPrHead(prHead: (repo: string, number: string) => { ref: string; oid: string; } | null, repo: string, number: string): { ref: string; oid: string; } | null {
  try {
    const head = prHead(repo, number);
    return head && head.ref && head.oid ? head : null;
  } catch {
    return null;
  }
}

/**
 * #3254, #1756 RULING ITEM 7: A REVIEW-ONLY LANE'S OWNER DOES NOT OPEN A PULL REQUEST INTO IT -- refused before
 * anything runs or is sent, the cheap early half of `arm-pr`'s refusal (which is the one a bare `gh pr create` cannot
 * walk around: `arm-pr` runs in CI on the PR's own event, and this wrapper is only the door the org's sessions use).
 *
 * THE LOGIN IS ASKED ONLY WHEN THE DIFF TOUCHES A REVIEW-ONLY LANE, so an ordinary PR costs no call. A diff or a login
 * that cannot be read refuses, for `headTreeRefusal`'s reason: the pass this would otherwise print is for a PR nobody
 * checked. `edit` never refuses: it opens nothing, and `arm-pr` reads the PR's own author and files.
 *
 * @param mode the operation, `create` or `edit`
 * @param rest the args handed to `gh pr <mode>`
 * @param deps the git reader, the login reader and the lanes
 * @param deps.git runs one git command
 * @param deps.login reads the login the pull request is opened as
 * @param deps.lanes the review-only lanes, or null when they cannot be read
 */
export function authorshipRefusal(mode: string, rest: string[], { git = defaultGit, login = defaultLogin, lanes = loadLanes() }: AuthorshipDeps = {}): string | null {
  if (mode !== "create") return null;
  const diff = localDiffReading(rest, git);
  if (!diff.ok) return `pr-open: REFUSED -- could not read the diff to check lane authorship (#3254): ${diff.why}. Nothing was sent.`;
  if (reviewOnlyPathsIn(diff.files, lanes).length === 0) return null;
  const author = loginOrWhy(login);
  if ("why" in author) return `pr-open: REFUSED -- this diff touches a review-only lane and \`gh api user\` (and the GraphQL \`viewer\` read after it) could not say who is opening it: ${author.why}. Nothing was sent (#3254).`;
  const refusal = laneAuthorshipRefusal({ author: author.login, files: diff.files, lanes });
  return refusal === null ? null : `pr-open: REFUSED -- ${refusal} Nothing was sent.`;
}

function loginOrWhy(login: () => string): { login: string; } | { why: string; } {
  try {
    return { login: login() };
  } catch (error) {
    return { why: messageOf(error).split("\n")[0] };
  }
}

/**
 * agent-org#753: THE REPOSITORY A PULL REQUEST OPENS IN WHEN IT IS NOT THIS TREE'S, or null when it is (or when nothing can say). The one
 * single repository the Regions of the rows the body closes name -- `atomaut:src/x.ts` is the declared repository keyed `agent-org`, a bare
 * path is the row's stated repository or else the project's first -- or an explicit `--repo`, which outranks it. Compared with the repository
 * this tree's `origin` is; `Closes: none`, a row that cannot be read or has no Region, and Regions spread over several repositories name none,
 * and the tree's own `origin/<head>` is read as ever. OFF when no `branchHead` is wired, which is every direct caller of `main` (the entry block wires it).
 * An origin that cannot be read proves nothing about the tree, so the target repository is asked about the branch.
 * @param deps the operation, the args and the row body the repository is worked out from, and the readers it asks
 * @param deps.mode the operation, `create` or `edit`
 * @param deps.rest the args handed to `gh pr <mode>`
 * @param deps.body the row body whose Regions name the repository
 * @param deps.git runs one git command
 * @param deps.rowBody reads a row's body from GitHub
 * @param deps.rootFiles the repository's root files, when a test injects them
 * @param deps.code the project's code repositories
 * @param deps.branchHead reads a branch's commit in a repository
 */
export function otherRepositoryOf({ mode, rest, body, git = defaultGit, rowBody, rootFiles, code, branchHead }: OtherRepositoryDeps): string | null {
  if (mode !== "create" || !branchHead || flagAfter(rest, "--head") === null) return null;
  const target = flagAfter(rest, "--repo") ?? (rowBody ? regionRepository(body, { rowBody, rootFiles, code }) : null);
  if (target === null) return null;
  const slug = remoteSlugOf(git);
  return slug !== undefined && slug.toLowerCase() === target.toLowerCase() ? null : target;
}

/**
 * agent-org#753: the ONE repository the Regions of the rows a body closes are written against, or null. Pure over `rowBody`.
 * An unread row is refused by `regionStep`, in its own words, not here.
 * @param body the pull request body
 * @param deps the reader of a row's body and the project's code repositories
 * @param deps.rowBody reads a row's body from GitHub
 * @param deps.rootFiles the repository's root files, when a test injects them
 * @param deps.code the project's code repositories
 */
function regionRepository(body: string, { rowBody, rootFiles, code = homeProjectDeclaration().code }: {
        rowBody: (number: number, repo?: string) => string; rootFiles?: Set<string>; code?: readonly { key: string; repo: string; }[];
    }): string | null {
  const closes = extractClosesDeclaration(body);
  if (closes.kind !== "closes") return null;
  const repositories = new Set<string>();
  for (const reference of closesReferences(closes)) {
    if (!addRowRepositories(reference, { rowBody, rootFiles, code }, repositories)) return null;
  }
  return repositories.size === 1 ? [...repositories][0] : null;
}

function addRowRepositories(reference: ClosesReference, { rowBody, rootFiles, code }: {
        rowBody: (number: number, repo?: string) => string; rootFiles?: Set<string>; code: readonly { key: string; repo: string; }[];
    }, repositories: Set<string>): boolean {
  const read = rowBodyOrWhy(reference, rowBody);
  if ("why" in read) return false;
  const declared = declaredRegionFiles(read.text, rootFiles ? { rootFiles } : undefined);
  if (declared === null) return false;
  const repos = repositoriesOfDeclared({ declared, text: read.text, code });
  if (repos === null) return false;
  repos.forEach((repo) => repositories.add(repo));
  return true;
}

function repositoriesOfDeclared({ declared, text, code }: { declared: string[]; text: string; code: readonly { key: string; repo: string; }[]; }): string[] | null {
  const repositories: string[] = [];
  for (const entry of declared) {
    if (!addRepositoryOf({ entry, text, code }, repositories)) return null;
  }
  return repositories;
}

function addRepositoryOf({ entry, text, code }: { entry: string; text: string; code: readonly { key: string; repo: string; }[]; }, repositories: string[]): boolean {
  const repo = repositoryOfEntry(entry, text, code);
  if (repo === undefined) return false;
  repositories.push(repo);
  return true;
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
 * @param [deps]
 * @param deps.git Pure over an injected `git`, and it refuses rather than guesses: a checkout on another branch, a detached HEAD, an unreadable ref, or a tree whose HEAD is not `origin/B`'s commit (behind it, or ahead of it with commits GitHub does not have) each name both sides.
 * @param deps.crossRepo the string or literal
 * @param deps.branchHead the function
 * @returns the refusal, or null when the tree under test is the head being sent
 */
export function headTreeRefusal(mode: string, rest: string[], { git = defaultGit, crossRepo = null, branchHead }: HeadTreeDeps = {}): string | null {
  if (mode !== "create") return null;
  const head = flagAfter(rest, "--head");
  if (head === null) return null;
  const read = (args: string[]) => readOrNull(git, args);
  const branch = read(["rev-parse", "--abbrev-ref", "HEAD"]);
  if (branch !== head) return wrongBranchRefusal(head, read, branch);
  const local = read(["rev-parse", "HEAD"]);
  if (crossRepo !== null && branchHead) return otherRepositoryHeadRefusal({ head, repo: crossRepo, local, branchHead });
  return remoteMismatchRefusal(head, local, read(["rev-parse", `refs/remotes/origin/${head}`]));
}

function wrongBranchRefusal(head: string, read: (args: string[]) => string | null, branch: string | null): string {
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
function whereTreeStands(read: (args: string[]) => string | null, branch: string | null): string {
  return branch === null ? "a checkout git could not read"
    : branch === "HEAD" ? `a detached HEAD at \`${read(["rev-parse", "--short", "HEAD"]) ?? "(unknown)"}\``
      : `\`${branch}\``;
}

/**
 * agent-org#753: THE BRANCH OF THE REPOSITORY THE PULL REQUEST OPENS IN, READ FROM THAT REPOSITORY. `origin/<head>` is this tree's own remote, and
 * for a row whose Region is another repository's (a11ign#4889: `atomaut:` paths, branch pushed to a11ign/agent-org) it is "unreadable --
 * push the branch first" whatever was pushed, so the row stalled with finished work. A branch the repository does not hold, one it holds at
 * another commit, and a read that fails each refuse and name the repository; none is read as a match. `null` is "this tree is that head".
 * @param deps the branch the pull request opens from, the repository it opens in, the commit the Acceptance runs on, and the branch reader
 * @param deps.head the branch the pull request opens from
 * @param deps.repo the repository the pull request opens in
 * @param deps.local the commit the Acceptance runs on
 * @param deps.branchHead the commit `repo` holds `branch` at, or null when it holds none
 */
function otherRepositoryHeadRefusal({ head, repo, local, branchHead }: { head: string; repo: string; local: string | null; branchHead: (repo: string, branch: string) => string | null; }): string | null {
  const held = heldBranchOrWhy(branchHead, repo, head);
  if ("why" in held) return `pr-open: REFUSED -- could not read branch \`${head}\` of ${repo} (${held.why}), where this pull request opens, so the tree under `
    + `test cannot be compared with its head. Retry once GitHub answers. ${OTHER_REPO_NOTHING_RAN}`;
  if (held.commit === null) return `pr-open: REFUSED -- ${repo} holds no branch \`${head}\`, and the pull request opens there (the row's Region names ${repo}). `
    + `Push \`${head}\` to ${repo} first. ${OTHER_REPO_NOTHING_RAN}`;
  if (local === null || local !== held.commit) return `pr-open: REFUSED -- this tree is on \`${head}\` at \`${local ?? "(unreadable)"}\`, but ${repo} holds \`${head}\` at \`${held.commit}\`. `
    + `The Acceptance would test a tree that is not the head GitHub opens; push or pull until they are the same commit. ${OTHER_REPO_NOTHING_RAN}`;
  return null;
}

function heldBranchOrWhy(branchHead: (repo: string, branch: string) => string | null, repo: string, head: string): { commit: string | null; } | { why: string; } {
  try {
    return { commit: branchHead(repo, head) };
  } catch (error) {
    return { why: messageOf(error).split("\n")[0] };
  }
}

/**
 * #4386: A CREATE THAT CANNOT NAME ITS OWNER IS REFUSED, BEFORE IT SENDS. `labelAfterCreate` skipped silently for a tree nobody stamped and
 * a row that named no session, and for an owner `isLiveSession` does not know -- and an unlabelled pull request of another repository has no
 * owner the gate can name, so every order about it (agent-org#436: a red check, then a review verdict) went to `ceo` to be routed by hand.
 * The two ways to be stamped: the tree's `.a11y-owner`, or a `Closes <owner/repo>#<n>` line naming a row that carries `session:<name>`.
 * An edit never creates a label, so it is not asked. `null` when the owner is a live session.
 * @param mode the operation, `create` or `edit`
 * @param owner the session the tree names, or null
 */
export function unstampableRefusal(mode: string, owner: string | null): string | null {
  const notRefusable = mode !== "create" || (owner !== null && isOwnerSession(owner));
  if (notRefusable) return null;
  const why = owner === null ? "no session could be named as its owner" : `\`${owner}\` is not a live session`;
  return `pr-open: REFUSED -- ${why}, so the pull request would carry no \`${SESSION_PREFIX}*\` label and every order about it would go to \`ceo\` `
    + "(#4386). Either stamp this worktree (`.a11y-owner`, which `row-claim claim` writes, or `atomaut session:claim` in the person's own interactive session) or put `Closes <owner/repo>#<n>` in the body, "
    + `naming a row that carries \`${SESSION_PREFIX}<you>\`. Nothing was sent to GitHub.`;
}

/**
 * A11-464: a session that can own a pull request: a live one, or the person's own interactive session (`session:claim`).
 * @param name the session's name
 */
export function isOwnerSession(name: string): boolean {
  return name === INTERACTIVE_SESSION || isLiveSession(name);
}
