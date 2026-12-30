/**
 * The refusals only a `create` meets, for what is being opened and by whom: a draft without a reason, a review-only lane's owner, and no live session to own it.
 */
import { factOf, readOrNull } from "../../lib/unreadable.ts";
import { laneAuthorshipRefusal, loadLanes, reviewOnlyPathsIn } from "../../ownership/lane-ownership.ts";
import { SESSION_PREFIX } from "../../project/project-vocabulary.ts";
import { isLiveSession } from "../../pulls/arm-pr-program.ts";
import { INTERACTIVE_SESSION } from "../../worktree/worktree-owner-program.ts";
import { defaultGit, defaultLogin, localDiffReading } from "../git-and-row-reads.ts";
import { messageOf } from "../invocation-arguments.ts";
import type { AuthorshipDependencies, LoginOrWhy, LoginReader } from "./create-only-refusals.types.ts";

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
  if (mode !== "create" || !rest.includes("--draft") || /^Draft-because:[ \t]*\S/m.test(body)) return null;
  return "pr-open: REFUSED -- `--draft` without a reason. An approved draft is a wait with no purpose, and the reviewer and the merge queue are "
    + "the gate, so open it READY (drop `--draft`). If it genuinely must not be reviewed yet, add a line to the body: "
    + "`Draft-because: <reason>`, for example `Draft-because: work in progress, do not review`. Nothing was sent (a11ign#5036).";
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
 * @param dependencies the git reader, the login reader and the lanes
 * @param dependencies.git runs one git command
 * @param dependencies.login reads the login the pull request is opened as
 * @param dependencies.lanes the review-only lanes, or why they cannot be read
 */
export function authorshipRefusal(mode: string, rest: string[], { git = defaultGit, login = defaultLogin, lanes = factOf(loadLanes(), "the lanes file is absent or is not well formed") }: AuthorshipDependencies = {}): string | null {
  if (mode !== "create") return null;
  const diff = localDiffReading(rest, git);
  if (!diff.ok) return `pr-open: REFUSED -- could not read the diff to check lane authorship (#3254): ${diff.why}. Nothing was sent.`;
  const known = readOrNull(lanes);
  if (reviewOnlyPathsIn(diff.files, known).length === 0) return null;
  const author = loginOrWhy(login);
  if ("why" in author) return `pr-open: REFUSED -- this diff touches a review-only lane and \`gh api user\` (and the GraphQL \`viewer\` read after it) could not say who is opening it: ${author.why}. Nothing was sent (#3254).`;
  const refusal = laneAuthorshipRefusal({ author: author.login, files: diff.files, lanes: known });
  return refusal === null ? null : `pr-open: REFUSED -- ${refusal} Nothing was sent.`;
}

function loginOrWhy(login: LoginReader): LoginOrWhy {
  try {
    return { login: login() };
  } catch (error) {
    return { why: messageOf(error).split("\n", 1)[0] };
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
  const isNotRefusable = mode !== "create" || (owner !== null && isOwnerSession(owner));
  if (isNotRefusable) return null;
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
