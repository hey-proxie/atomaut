// @ts-check
/**
 * The parts of a reviewer's start and end that run no program: the `git` arguments, the bounds and the words of each refusal. `reviewer-start-async/` runs the programs for the board, and `prompt-session/reviewer-repoint/` those of a re-point.
 */

import { firstLine } from "../../agents/herdr-agents.ts";
import { isTokenRefreshNeeded } from "../../gh/app-token-cache.ts";
import type { AppIdentity } from "../../host/host-config.ts";
import { CHECKOUT_REFUSAL_PREFIX } from "../board-view/pull-reviews/pull-review-state.ts";
import type { LinkResult } from "./index.types.ts";
import { DEPENDENCIES_REFUSAL_PREFIX } from "./review-tree/dependencies-refusal.ts";
import type { ReviewRefusal } from "./review-tree/review-checkout.types.ts";
import { REVIEWER_TOKEN_REFRESH_SECONDS } from "./reviewer-environment.ts";
import type { CheckoutAnswer, CheckoutMismatchFacts, CheckoutRequest, StderrCarrier } from "./reviewer-start-steps.types.ts";

/** How long one `git` call of a review tree may run. */
export const GIT_TIMEOUT_MS = 30_000;

/** How long a tree's install may run: the tick waits on it, so a registry that hangs must end in a refusal, not a stalled tick. */
export const TREE_INSTALL_TIMEOUT_MS = 300_000;

/**
 * What an outside reviewer's checkout says in its prompt in place of the dependencies line: nothing is linked and nothing is run, so the
 * Acceptance is read for what it asks, and not run (#1311).
 */
export const OUTSIDE_CHECKOUT_NOTE = "Nothing is linked in this checkout and nothing in it is run: the pull request is read, so the Acceptance is read for what it asks and is not run.";

/**
 * The `git` calls that make and remove a review tree, spelled once for the board (`reviewer-start-async/`) and for a re-point before a direct prompt (`prompt-session/reviewer-repoint/checkout.ts`). Each is what FOLLOWS `-C <checkout>`: the
 * call sites write the `-C` and the checkout themselves, so each names the repository it asks (`git-reads-name-their-checkout.test.ts` reads them as text).
 */
export const REVIEW_GIT = {
  fetch: (pr: number, ref: string) => ["fetch", "--quiet", "origin", `+refs/pull/${pr}/head:${ref}`],
  head: (ref: string) => ["rev-parse", "--verify", ref],
  detach: (head: string) => ["checkout", "--quiet", "--detach", head],
  add: (path: string, head: string) => ["worktree", "add", "--quiet", "--force", "--detach", path, head],
  at: () => ["rev-parse", "HEAD"],
  remove: (path: string) => ["worktree", "remove", "--force", path],
  prune: () => ["worktree", "prune"],
  dropRef: (ref: string) => ["update-ref", "-d", ref],
  /**
   * The branch `branch` (a pull request's base, or its head when the pull reference is missing), by name, into the private ref `ref` and no other (A11-375): never `origin/<branch>`, which is only as fresh as the clone's last
   * fetch. `--refmap=` stops git updating the clone's `origin/<branch>` beside it, as it does for a fetch of a branch the remote's configured refspec maps.
   */
  fetchBranch: (branch: string, ref: string) => ["fetch", "--quiet", "--refmap=", "origin", `+refs/heads/${branch}:${ref}`],
  mergeBase: (ref: string, head: string) => ["merge-base", ref, head],
  /** The paths `head` changes since `mergeBase`: both sides of a rename, as `src/lib/changed-files.ts` explains, NUL-separated so no path is quoted. */
  changedPaths: (mergeBase: string, head: string) => ["diff", "--name-only", "--no-renames", "-z", mergeBase, head],
};

/**
 * The refusal for pull request `pr` when `base` cannot name a branch to fetch, else `null`. PURE. None given, or a name git would refuse as a branch (`git check-ref-format`'s rules: no control character, space,
 * `~ ^ : ? * [ \`, `..` or `@{`, no leading `-` or `.`, no trailing `/`, `.` or `.lock`), since only such a name could make the refspec `+refs/heads/<base>:<ref>` mean more than one branch. Every name a code host can
 * give a branch passes, `release+1` and `feat/@x` among them.
 */
export function baseNameRefusal(pr: number, base: string): ReviewRefusal | null {
  if (base === "") return { refusal: `no review diff for PR #${pr}: the code host gave no base branch for it, so its own diff cannot be worked out` };
  return isBranchName(base) ? null : { refusal: `no review diff for PR #${pr}: its base \`${base}\` is not a branch name this checkout fetches` };
}

/** A character no branch name holds: a space, a control character, or one of `~ ^ : ? * [ \\`. */
const REFUSED_IN_A_BRANCH = /[\p{Cc} ~^:?*\[\\]/v;

/** Whether `name` is one git takes as a branch, by `git check-ref-format`'s rules, read without running git. PURE. */
export const isBranchName = (name: string): boolean =>
  !REFUSED_IN_A_BRANCH.test(name) && !/\.\.|@\{|\/\/|^[-./]|\/\.|[/.]$|\.lock(?:\/|$)/u.test(name) && name !== "@";

/**
 * The refusal for pull request `pr` when a git call of its review diff against `base` threw `error`. PURE.
 * @param pr the pull request's number
 * @param base the branch the diff is against
 * @param error what the git call threw
 */
export const reviewDiffRefusal = (pr: number, base: string, error: unknown): ReviewRefusal => ({ refusal: `no review diff for PR #${pr} against ${base} (${firstLine(error)})` });

/** The paths in `output`, what `git diff --name-only -z` printed, in its order. PURE. */
export const changedPathsOf = (output: string): string[] => output.split("\0").filter((path) => path !== "");

/**
 * The refusal when the tree is not at the head asked for or is not there, else `null`. PURE.
 * @param checkout the checkout being judged
 * @param checkout.pr the pull request it is for
 * @param checkout.path where its tree is
 * @param checkout.head the head the tree must be at
 * @param checkout.at the head the tree is at, or empty when it is at none
 * @param checkout.present says whether the tree is there
 */
export function checkoutMismatch({ pr, path, head, at, present }: CheckoutMismatchFacts): ReviewRefusal | null {
  return at === head && present() ? null : { refusal: `${CHECKOUT_REFUSAL_PREFIX}: ${path} is at ${at || "nothing"}, not PR #${pr}'s head ${head}` };
}

/**
 * The refusal when the checkout of pull request `pr` at `path` could not be made because of `why`. PURE.
 * @param pr the pull request's number
 * @param path where the checkout was to be made
 * @param why the reason the checkout could not be made
 */
export const checkoutRefusedBecause = (pr: number, path: string, why: string): ReviewRefusal => ({ refusal: `${CHECKOUT_REFUSAL_PREFIX} for PR #${pr} at ${path} (${why})` });

/**
 * The refusal when a git call of the checkout threw. PURE.
 * @param pr the pull request's number
 * @param path where the checkout was to be made
 * @param error what the git call threw
 */
export const checkoutRefusal = (pr: number, path: string, error: unknown): ReviewRefusal => checkoutRefusedBecause(pr, path, gitReason(error));

/**
 * What git itself said when a call threw `error`: its first `fatal:` or `error:` line, else the first line it wrote, else the error's own first line (a program that could not start or was cut at its bound has no `stderr`). The first line
 * of the error's message is only `Command failed: git ...` (HEY-262). PURE.
 * @param error what the git call threw
 */
export function gitReason(error: unknown): string {
  const lines = String((error as StderrCarrier | null)?.stderr ?? "").split("\n").map((line) => line.trim()).filter((line) => line !== "");
  return firstLine(lines.find((line) => /^(?:fatal|error):/.test(line)) ?? lines[0] ?? error);
}

/**
 * What the checkout answers once its dependency step answered `unlinked`: the tree, with the note the step gave, or the refusal naming the step's reason. PURE.
 * @param checkout the checkout being made
 * @param checkout.pr the pull request it is for
 * @param checkout.path where its tree is
 * @param checkout.head the head the tree is at
 * @param unlinked what the dependency step answered
 */
export function linkedCheckout({ pr, path, head }: CheckoutRequest, unlinked: LinkResult | null): CheckoutAnswer {
  if (typeof unlinked === "string") return { refusal: `${DEPENDENCIES_REFUSAL_PREFIX} for PR #${pr} at ${path} (${unlinked})` };
  return unlinked === null ? { path, head } : { path, head, note: unlinked.note };
}

/**
 * What every ledger line of one removal says about it. PURE.
 * @param path the checkout's tree that is removed
 * @param session the reviewer instance that ended
 */
export const removalLine = (path: string, session: string) => ({ path, caller: "removeReviewCheckout", reason: `the reviewer instance ${session} ended (#2401)` });

/**
 * Does the token cache in `directory` need a new mint at `now` (ms)?
 * @param directory the token cache's directory
 * @param now the time, in milliseconds
 */
export const isTokenStale = (directory: string, now: number): boolean => isTokenRefreshNeeded({ cacheDir: directory, role: "reviewer", now: now / 1000, marginSeconds: REVIEWER_TOKEN_REFRESH_SECONDS });

/**
 * The mint's whole environment: a PATH and the app's identity, with the scratch directory it writes the token into. The key is named here and nowhere else. PURE.
 * @param app the reviewer app's identity
 * @param scratch the directory the mint writes the token into
 */
export const mintEnvironment = (app: AppIdentity, scratch: string): Record<string, string> => ({ PATH: process.env.PATH ?? "", A11Y_APP_ID: app.appId, A11Y_APP_KEY_PATH: app.keyPath, A11Y_APP_TOKEN_DIR: scratch,
  ...(app.installationId !== undefined && { A11Y_APP_INSTALLATION_ID: app.installationId }) });

/**
 * The refusal when the mint exited non-zero, from what it printed on stderr or why it could not start. PURE.
 * @param reason what the mint printed on stderr, or why it could not start
 */
export const mintRefusal = (reason: string): string => `the reviewer's app token could not be minted: ${firstLine(reason)}`;

/**
 * The refusal when the token cache could not be written (a checkout that is a file, a read-only disk). PURE.
 * @param directory the token cache's directory
 * @param cause why the cache could not be written
 */
export const tokenCacheRefusal = (directory: string, cause: unknown): string => `the reviewer's token cache at ${directory} could not be refreshed: ${firstLine(Error.isError(cause) ? cause.message : String(cause))}`;

/**
 * The refusal when the reviewer's token could not be put in its tree. PURE.
 * @param session the reviewer instance whose spawn is refused
 * @param reason why the token could not be put in its tree
 */
export const mintedRefusal = (session: string, reason: string): ReviewRefusal => ({ refusal: `no reviewer spawn for "${session}": ${reason}` });

/** The `git` arguments that list a tree's uncommitted paths, after `-C <tree>`. */
export const UNCOMMITTED_STATUS = ["status", "--porcelain"];

/**
 * The paths `git status --porcelain` names. PURE.
 * @param porcelain what `git status --porcelain` printed
 */
export const uncommittedPathsIn = (porcelain: string): string[] => porcelain.split("\n").filter((line) => line !== "").map((line) => line.slice(3));
