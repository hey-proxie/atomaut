// @ts-check

/**
 * Only the sequencing of awaited calls is written twice: every pure piece the two forms share is exported from the file it lives in and called by both, and `reviewer-start-async.test.ts` holds each pair to the same program calls, in the same order, and the same answer for a success and for each refusal.
 * The synchronous forms stay: row mode (`wake.ts`) still starts its reviewers through them.
 */

import { closeReviewerAsync } from "./reviewer-workspaces.ts";
import { type CheckoutDeps, reviewTreeLocation, reviewRepoRootOf, reviewRefsOf } from "./review-checkout.ts";
import { giveRootPackages, ownStoreArgs } from "./own-packages.ts";
import { type LinkResult, REAL_LINK_FS, type LinkFs, unlinkModules, reviewDependencyStep, linkReviewDependencies, withOwnSources, linkCloneEntries, keyedPlan } from "./review-links.ts";
import { fetchReviewHead, type ExpectedHead } from "./review-head-fetch.ts";
import type { ExecOptions } from "../../plugins/manifest.types.ts";
import { GIT_TIMEOUT_MS, TREE_INSTALL_TIMEOUT_MS, REVIEW_GIT, checkoutMismatch, OUTSIDE_CHECKOUT_NOTE, linkedCheckout, checkoutRefusal, checkoutRefusedBecause, baseNameRefusal, reviewDiffRefusal, changedPathsOf, removalLine, uncommittedPathsIn, UNCOMMITTED_STATUS, mintedRefusal, tokenIsStale, mintEnvironment, mintRefusal, tokenCacheRefusal } from "./reviewer-start-steps.ts";
import { sandboxGitEnv } from "../../lib/git-env.ts";
import { realExecAsync } from "../../plugins/real-seams.ts";
import { programFailure, firstLine, herdrRunAsync, openPaneAsync, closedNoteAsync } from "../../agents/herdr-agents.ts";
import { pnpmCliInvocation } from "../../lib/npm-cli-executable.ts";
import { claudeReviewerEnvironment, prepareClaudeReviewer } from "./claude-reviewer.ts";
import { INSIDE, type ReviewTrust, OUTSIDE } from "../../review/review-trust.ts";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { REVIEW_CHECKOUT_ROOT, reviewCheckoutPath, type ReviewerApp, APP_TOKEN_SCRIPT, reviewerTokenDir, APP_TOKEN_MINT_TIMEOUT_MS } from "./reviewer-environment.ts";
import { clearedBeforeInstall, installArgs, installFailed, installFinished, type TreeInstallAsync, type TreeInstallFacts, uiSteps, uiStepFailed } from "./review-install.ts";
import type { ReviewDiff } from "./review-diff.ts";
import { recordRemoval } from "../../worktree/worktree-removal-log.ts";
import type { Depth } from "../../review/review-depth.ts";
import { type ReviewerEntry, reviewerToStart, paneEnvironment, startInvocation, startRefusal } from "./reviewer-invocation.ts";
import type { AppIdentity } from "../../host/host-config.ts";
import { join } from "node:path";

export { closeReviewerAsync };

/** A `git` that answers a promise: the synchronous `git`'s arguments (`cwd` and `timeout` of its options are the ones read), and it rejects as the synchronous one throws. */
export type GitAsync = (cmd: string, args: string[], opts?: { cwd?: string; timeout?: number; }) => Promise<string>;

/** The checkout's dependencies as the async forms take them: a `git` that answers a promise, and a dependency step that may. The rest are the synchronous forms'. */
export type CheckoutDepsAsync = Omit<CheckoutDeps, "git" | "link"> & { git?: GitAsync; link?: (args: { path: string; repoRoot: string; }) => LinkResult | Promise<LinkResult>; };

/** The environment options that give a program exactly `env` and nothing of this process's: what a synchronous spawn given an `env` does, which `realExecAsync` (it lays `env` over this process's) does not. */
const exactly = (env: Record<string, string>): Pick<ExecOptions, "env" | "withoutEnv"> => ({ env, withoutEnv: Object.keys(process.env).filter((name) => !(name in env)) });

/**
 * The one real `git` of the async forms: 30 s, with every `GIT_*` variable of this process taken off (what `sandboxGitEnv` does), as the synchronous `defaultGit` runs it.
 *
 * @param cmd the program to run, `git`
 * @param args the arguments of the git call
 * @param opts the timeout and folder of the call, when given
 */
export const defaultGitAsync: GitAsync = (cmd, args, opts) => runProgram(cmd, args, { timeoutMs: opts?.timeout ?? GIT_TIMEOUT_MS,
  withoutEnv: withoutGitEnv(),
  ...(opts?.cwd === undefined ? {} : { cwd: opts.cwd }) });

/** The variables of this process that `sandboxGitEnv` removes (every `GIT_*`), as the names `realExecAsync` takes off a program's environment. */
function withoutGitEnv(): string[] {
  const scrubbed = sandboxGitEnv();
  return Object.keys(process.env).filter((name) => !(name in scrubbed));
}

/**
 * Runs `file` and resolves its stdout, or rejects with {@link programFailure}'s error: the async form of a synchronous file exec.
 * Async, so a program does not hold the board's loop while it runs.
 *
 * @param file the program to run
 * @param args its arguments
 * @param options how it runs: its timeout, folder and environment
 */
async function runProgram(file: string, args: string[], options: ExecOptions): Promise<string> {
  const answer = await realExecAsync(file, args, options);
  if (answer.status === 0) return answer.stdout;
  throw programFailure(file, args, answer);
}

/**
 * The one real install: `pnpm` in `cwd`, bounded as the synchronous one is.
 *
 * @param call the folder to install in and the pnpm arguments
 * @param call.cwd the folder pnpm runs in
 * @param call.args the pnpm arguments
 */
export const defaultInstallAsync: TreeInstallAsync = async ({ cwd, args }) => {
  const pnpm = pnpmCliInvocation(args);
  await runProgram(pnpm.command, pnpm.args, { cwd, timeoutMs: TREE_INSTALL_TIMEOUT_MS });
};

/**
 * {@link import("../../reviewer/reviewer-gate-sync.ts").prepareReviewCheckout} over an async `git` and an async dependency step: the same tree, the same calls in the same order, the same answers. Given `expected` (the port's alone, HEY-262), a head
 * whose pull reference cannot be fetched is fetched from its branch ({@link fetchReviewHead}).
 * Worktree add makes the missing parents of the tree, so the first tree needs no directory made for it.
 *
 * @param request the pull request, its session and the checkout's dependencies
 * @param request.pr the pull request's number
 * @param request.session the reviewer's session, which names its checkout
 * @param request.trust whether the reviewer is inside or outside the trust boundary; an outside reviewer's tree is not linked
 * @param request.git runs git and answers its output; the real git by default
 * @param request.exists tells whether a path exists
 * @param request.root the folder the review checkouts are made in
 * @param request.repoRoot the clone the tree is made from, when the caller names one
 * @param request.link links the tree's dependencies; the async step by default
 * @param request.expected the head the port expects the pull request to be at, when given
 */
export async function prepareReviewCheckoutAsync({ pr, session, trust = INSIDE, git = defaultGitAsync, exists = existsSync, root = REVIEW_CHECKOUT_ROOT, repoRoot: given, link, expected }:
  { pr: number; session: string; trust?: ReviewTrust; expected?: ExpectedHead; } & CheckoutDepsAsync): Promise<{ path: string; head: string; note?: string; } | { refusal: string; }> {
  const path = reviewCheckoutPath(session, root);
  const where = reviewTreeLocation(session, given);
  if ("refusal" in where) return where;
  const { repoRoot, ref: refOf } = where;
  return checkoutOrRefusalAsync({ pr, path, repoRoot, ref: refOf(pr), trust, git, exists, link, expected });
}

type TreeCheckout = { pr: number; path: string; repoRoot: string; ref: string; trust: ReviewTrust; git: GitAsync; exists: (path: string) => boolean; link: CheckoutDepsAsync["link"]; expected: ExpectedHead | undefined; };

async function checkoutOrRefusalAsync(request: TreeCheckout): Promise<{ path: string; head: string; note?: string; } | { refusal: string; }> {
  try {
    return await checkoutTreeAsync(request);
  } catch (err) {
    return checkoutRefusal(request.pr, request.path, err);
  }
}

async function checkoutTreeAsync({ pr, path, repoRoot, ref, trust, git, exists, link, expected }: TreeCheckout): Promise<{ path: string; head: string; note?: string; } | { refusal: string; }> {
  const unfetched = await fetchReviewHead({ run: (args) => git("git", ["-C", repoRoot, ...args]), pr, ref, expected });
  if (unfetched !== null) return checkoutRefusedBecause(pr, path, unfetched);
  const head = (await git("git", ["-C", repoRoot, ...REVIEW_GIT.head(ref)])).trim();
  const moved = await placeCheckoutAsync({ pr, path, repoRoot, head, git, exists });
  if (moved !== null) return moved;
  if (trust === OUTSIDE) return { path, head, note: OUTSIDE_CHECKOUT_NOTE };
  const linkDependencies = link ?? linkReviewTreeAsync;
  return linkedCheckout({ pr, path, head }, await linkDependencies({ path, repoRoot }));
}

async function placeCheckoutAsync({ pr, path, repoRoot, head, git, exists }: Pick<TreeCheckout, "pr" | "path" | "repoRoot" | "git" | "exists"> & { head: string; }): Promise<{ refusal: string; } | null> {
  if (exists(path)) await git("git", ["-C", path, ...REVIEW_GIT.detach(head)]);
  else await git("git", ["-C", repoRoot, ...REVIEW_GIT.add(path, head)]);
  const at = (await git("git", ["-C", path, ...REVIEW_GIT.at()])).trim();
  return checkoutMismatch({ pr, path, head, at, present: () => exists(path) });
}

/**
 * THE ASYNC DEPENDENCY STEP OF A REVIEW TREE at `path`, fed from the clone at `repoRoot`: the step the tree's shape picks
 * ({@link reviewDependencyStep}), then the `ui/` package's tooling (A11-459), whichever step it was. `fs` does the linking and `install` every
 * install. THE ASYNC FORM ONLY runs the `ui/` steps: the synchronous start stays off them, since `repointedForReviewer` runs it on the board's
 * thread. A `ui/` step that fails starts the tree with a note.
 */
export async function linkReviewTreeAsync({ path, repoRoot, fs = REAL_LINK_FS, install = defaultInstallAsync }: { path: string; repoRoot: string; fs?: LinkFs; install?: TreeInstallAsync; }): Promise<LinkResult> {
  const linked = await linkRootAsync({ path, repoRoot, fs, install });
  return typeof linked === "string" ? linked : await withUiTooling({ path, fs, install }, linked);
}

/** The root's packages of the tree at `path`: its own, installed with `install`, when the clone at `repoRoot` does not have the ones it pins (`own-packages.ts`, HEY-275), else links into the clone over `fs`. */
async function linkRootAsync({ path, repoRoot, fs, install }: TreeLinking): Promise<LinkResult> {
  unlinkModules(fs, path);
  return await giveRootPackages({ path, repoRoot, install, linkFromClone: () => linkFromCloneAsync({ path, repoRoot, fs, install }) });
}

/** A review tree, the clone it takes packages from, and what links and installs them. */
type TreeLinking = { path: string; repoRoot: string; fs: LinkFs; install: TreeInstallAsync; };

/** {@link import("../../reviewer/reviewer-gate-sync.ts").linkShapedDependencies} for `path` and `repoRoot` over `fs` and an async `install`. */
async function linkFromCloneAsync({ path, repoRoot, fs, install }: TreeLinking): Promise<LinkResult> {
  const where = { path, repoRoot };
  const linked = reviewDependencyStep(fs, where) === "hybrid"
    ? linkReviewDependencies({ path, repoRoot, fs })
    : await linkKeyedDependenciesAsync({ path, repoRoot, fs, install });
  return withOwnSources(fs, where, linked);
}

/** {@link import("../../reviewer/reviewer-gate-sync.ts").linkKeyedDependencies} over an async install.
 *
 * @param request the review tree and the clone it takes packages from
 * @param request.path the review tree whose packages are linked or installed
 * @param request.repoRoot the clone the packages are taken from
 * @param request.fs the file system the links are made over
 * @param request.install installs the packages the clone does not have; the async install by default
 */
export async function linkKeyedDependenciesAsync({ path, repoRoot, fs, install = defaultInstallAsync }: { path: string; repoRoot: string; fs: LinkFs; install?: TreeInstallAsync; }): Promise<LinkResult> {
  const plan = keyedPlan(fs, path, repoRoot);
  if ("answer" in plan) return plan.answer;
  if (plan.missing.length === 0) return linkCloneEntries({ fs, path, modules: plan.modules });
  return installMissingAsync({ fs, path, repoRoot, declared: plan.names, missing: plan.missing }, install);
}

async function installMissingAsync(facts: TreeInstallFacts, install: TreeInstallAsync): Promise<LinkResult> {
  const cleared = clearedBeforeInstall(facts.fs, facts.path);
  if (cleared !== null) return cleared;
  const failed = await installKeyedAsync(facts, install);
  return failed === null ? installFinished(facts) : failed.answer;
}

async function installKeyedAsync(facts: TreeInstallFacts, install: TreeInstallAsync): Promise<{ answer: LinkResult; } | null> {
  try {
    await install({ cwd: facts.path, args: installArgs(facts.fs, facts.path) });
    return null;
  } catch (err) {
    return { answer: installFailed(facts, err) };
  }
}

/** Runs the `ui/` steps of the tree at `path` (read through `fs`) with `install`, and answers `linked` with the note of the first that failed. */
async function withUiTooling({ path, fs, install }: { path: string; fs: LinkFs; install: TreeInstallAsync; }, linked: null | { note: string; }): Promise<LinkResult> {
  for (const step of uiSteps(fs, path, ownStoreArgs(path))) {
    const failed = await uiStepNote(install, step);
    if (failed !== null) return linked === null ? failed : { note: `${linked.note} ${failed.note}` };
  }
  return linked;
}

/** Runs one `ui/` `step` with `install`: `null`, or the note that says it failed. */
async function uiStepNote(install: TreeInstallAsync, step: ReturnType<typeof uiSteps>[number]): Promise<{ note: string; } | null> {
  try {
    await install(step);
    return null;
  } catch (err) {
    return uiStepFailed(step, err);
  }
}

/**
 * THE PULL REQUEST'S OWN DIFF, worked out by the tick (A11-375): pull request `pr`'s `base` is fetched by name into its private base ref, and `head` is diffed against its merge base with that, which is the
 * file list the code host shows for the pull request. The reviewer is told this list and does not work it out: its sandbox cannot fetch, so its `origin/<base>` is whatever the clone last fetched, and against
 * a stale one a branch that merged a newer `main` (agent-org#1970), or branched from one (a11ign#5755), carries every other ticket's files `main` gained since.
 * NO FALLBACK: no base name, a fetch that fails or no merge base is a refusal, and never a diff against the clone's `origin/<base>`. It runs through `git` in the repository `session`'s checkout is made in,
 * or in `given` when a caller names one.
 */
export async function reviewDiffAsync({ pr, session, base, head, git = defaultGitAsync, repoRoot: given }:
  { pr: number; session: string; base: string; head: string; git?: GitAsync; repoRoot?: string; }): Promise<ReviewDiff | { refusal: string; }> {
  const where = baseNameRefusal(pr, base) ?? reviewTreeLocation(session, given);
  if ("refusal" in where) return where;
  return diffOrRefusal({ git, repoRoot: where.repoRoot, ref: where.baseRef(pr), base, head }, pr);
}

/** {@link diffAgainstFetchedBase} for `where`, or the refusal for pull request `pr` naming why a git call of it threw. */
async function diffOrRefusal(where: Parameters<typeof diffAgainstFetchedBase>[0], pr: number): Promise<ReviewDiff | { refusal: string; }> {
  try {
    return await diffAgainstFetchedBase(where);
  } catch (err) {
    return reviewDiffRefusal(pr, where.base, err);
  }
}

/** Fetches `base` into `ref` in `repoRoot`, then answers what `head` changes since its merge base with that: every call through `git`, which rejects when one fails. */
async function diffAgainstFetchedBase({ git, repoRoot, ref, base, head }: { git: GitAsync; repoRoot: string; ref: string; base: string; head: string; }): Promise<ReviewDiff> {
  await git("git", ["-C", repoRoot, ...REVIEW_GIT.fetchBranch(base, ref)]);
  const baseTip = (await git("git", ["-C", repoRoot, ...REVIEW_GIT.head(ref)])).trim();
  const mergeBase = (await git("git", ["-C", repoRoot, ...REVIEW_GIT.mergeBase(ref, head)])).trim();
  return { base, baseTip, mergeBase, head, files: changedPathsOf(await git("git", ["-C", repoRoot, ...REVIEW_GIT.changedPaths(mergeBase, head)])) };
}

/** {@link import("../../reviewer/reviewer-gate-sync.ts").removeReviewCheckout} over an async `git`: the tree and its private refs removed, `null` when nothing is left, else why.
 * A keyed tree is a worktree of its clone, so it is removed from there: the primary's `git worktree remove` would not know it.
 *
 * @param request the pull request, its session and the checkout's dependencies
 * @param request.pr the pull request's number
 * @param request.session the reviewer's session, which names its tree
 * @param request.key the key of the tree's private refs, empty when it has none
 * @param request.git runs git and answers its output; the real git by default
 * @param request.exists tells whether a path exists
 * @param request.root the folder the review checkouts are made in
 * @param request.repoRoot the clone the tree is removed from, when the caller names one
 * @param request.record writes a removal's line to the log
 */
export async function removeReviewCheckoutAsync({ pr, session, key = "", git = defaultGitAsync, exists = existsSync, root = REVIEW_CHECKOUT_ROOT, repoRoot: given, record = recordRemoval }:
  { pr: number; session: string; key?: string; } & CheckoutDepsAsync): Promise<string | null> {
  const path = reviewCheckoutPath(session, root);
  const where = given === undefined ? reviewRepoRootOf(session) : { repoRoot: given };
  if ("refusal" in where) return `could not remove ${path} (${where.refusal})`;
  const { repoRoot } = where;
  return removeOrReasonAsync({ pr, path, session, key, git, exists, repoRoot, record });
}

type TreeRemoval = { pr: number; path: string; session: string; key: string; git: GitAsync; exists: (path: string) => boolean; repoRoot: string; record: typeof recordRemoval; };

async function removeOrReasonAsync(request: TreeRemoval): Promise<string | null> {
  try {
    return await removeTreeAsync(request);
  } catch (err) {
    return `could not remove ${request.path} (${firstLine(err)})`;
  }
}

async function removeTreeAsync({ pr, path, session, key, git, exists, repoRoot, record }: TreeRemoval): Promise<string | null> {
  if (exists(path)) await removeLoggedCheckoutAsync({ path, session, git, repoRoot, record });
  if (exists(path)) return `${path} is still there after \`git worktree remove\``;
  for (const ref of reviewRefsOf(pr, key)) await git("git", ["-C", repoRoot, ...REVIEW_GIT.dropRef(ref)]);
  return null;
}

/**
 * The one `git worktree remove`, WITH its line: `removing` BEFORE the delete, `removed` or `failed` after. A line that cannot be written is a removal that does not happen.
 *
 * @param request the tree to remove and what removes it
 * @param request.path the tree to remove
 * @param request.session the reviewer's session, which the removal's line names
 * @param request.git runs git and answers its output
 * @param request.repoRoot the clone the tree is a worktree of
 * @param request.record writes a removal's line to the log
 */
async function removeLoggedCheckoutAsync({ path, session, git, repoRoot, record }: { path: string; session: string; git: GitAsync; repoRoot: string; record: typeof recordRemoval; }): Promise<void> {
  const line = removalLine(path, session);
  record({ ...line, event: "removing" });
  const failure = await removeCheckoutOrCauseAsync({ path, git, repoRoot });
  if (failure !== null) {
    record({ ...line, event: "failed", detail: firstLine(failure.cause) });
    throw failure.cause;
  }
  record({ ...line, event: "removed" });
}

async function removeCheckoutOrCauseAsync({ path, git, repoRoot }: { path: string; git: GitAsync; repoRoot: string; }): Promise<{ cause: unknown; } | null> {
  try {
    await git("git", ["-C", repoRoot, ...REVIEW_GIT.remove(path)]);
    return null;
  } catch (cause) {
    return { cause };
  }
}

/** {@link import("../../reviewer/reviewer-gate-sync.ts").uncommittedPathsOf} over an async `git`: it rejects when git cannot read the tree, so a caller that removes a tree never removes one it could not inspect.
 *
 * @param path the tree whose uncommitted paths are listed
 * @param git runs git and answers its output; the real git by default
 */
export async function uncommittedPathsOfAsync(path: string, git: GitAsync = defaultGitAsync): Promise<string[]> {
  return uncommittedPathsIn(await git("git", ["-C", path, ...UNCOMMITTED_STATUS]));
}

/** {@link import("../../reviewer/reviewer-gate-sync.ts").spawnReviewer} over an async `herdr` and an async token mint: the same pane opened, the same agent started, the same refusals.
 * The token is in the tree before the pane opens, so the reviewer reads it and never the key. An outside reviewer has no app.
 *
 * @param order the run order
 * @param order.session the reviewer's session, which names its pane and checkout
 * @param order.cause what caused the start, when given
 * @param order.causeKey the key of that cause, when given
 * @param order.reviewDepth how deep the review goes, when given
 * @param order.model the model the reviewer runs, when given
 * @param order.trust whether the reviewer is inside or outside the trust boundary
 * @param agents the agents already running, by label and status
 * @param options the herdr run, the pane's environment and folder, and the readers the start needs
 * @param options.run runs herdr; the async herdr by default
 * @param options.env the environment the reviewer's pane is given
 * @param options.cwd the folder the reviewer starts in
 * @param options.tmpBase the folder the pane's scratch files go in
 * @param options.registry the reviewer entries the config holds, by session
 * @param options.codexConfig reads the Codex config, or null when there is none
 * @param options.token mints the reviewer's token in a tree; answers why it could not be made, or null when it is in the tree
 * @param options.claudeReady checks, for a review on Claude Code (HEY-397), that its sandbox works and trusts the tree; answers why it cannot, or null
 */
export async function spawnReviewerAsync(order: SpawnOrder, agents: { label: string; status: string; }[],
  { run = herdrRunAsync, env, cwd, registry, codexConfig, token, tmpBase, claudeReady = prepareClaudeReviewer }: {
    run?: (args: string[]) => Promise<string>; env?: Record<string, string>; cwd: string; tmpBase?: string;
    registry?: Record<string, ReviewerEntry>; codexConfig?: () => string | null; token?: (tree: string) => Promise<string | null>; claudeReady?: (tree: string) => Promise<string | null>;
  }): Promise<{ label: string; workspace: string; profile: { kind: string; model: string; effort: string; }; } | { refusal: string; }> {
  const start = reviewerToStart(order, agents, registry);
  if ("refusal" in start) return start;
  const unready = order.engine === "claude" ? await claudeReady(cwd) : null;
  if (unready !== null) return { refusal: `no reviewer spawn for "${start.session}": ${unready}` };
  return spawnPaneAsync({ order, session: start.session, run, env, cwd, tmpBase, codexConfig, token });
}

type SpawnOrder = { session: string; cause?: string; causeKey?: string; reviewDepth?: Depth; model?: string; trust?: ReviewTrust; engine?: "claude"; hidden?: string; };

type SpawnAnswer = { label: string; workspace: string; profile: { kind: string; model: string; effort: string; }; } | { refusal: string; };

type PaneSpawn = { order: SpawnOrder; session: string; run: (args: string[]) => Promise<string>; env?: Record<string, string>; cwd: string; tmpBase?: string; codexConfig?: () => string | null; token?: (tree: string) => Promise<string | null>; };

async function spawnPaneAsync({ order, session, run, env, cwd, tmpBase, codexConfig, token }: PaneSpawn): Promise<SpawnAnswer> {
  const minted = order.trust === OUTSIDE || token === undefined ? null : await token(cwd);
  if (minted !== null) return mintedRefusal(session, minted);
  const claude = order.engine === "claude" ? claudeReviewerEnvironment({ checkout: cwd, hidden: order.hidden }) : {};
  const pane = await openPaneAsync(run, session, { env: { ...paneEnvironment(session, order.trust, { env, cwd, tmpBase }), ...claude }, cwd: cwd, tmpBase });
  if ("refusal" in pane) return pane;
  return startPaneAgentAsync({ order, session, run, codexConfig, pane: pane.pane, workspace: pane.workspace });
}

type PaneAgent = { order: SpawnOrder; session: string; run: (args: string[]) => Promise<string>; codexConfig?: () => string | null; pane: string; workspace: string; };

async function startPaneAgentAsync({ order, session, run, codexConfig, pane, workspace }: PaneAgent): Promise<SpawnAnswer> {
  const invocation = startInvocation(order, session, pane);
  if ("refusal" in invocation) return { refusal: `${invocation.refusal}${await closedNoteAsync(run, workspace)}` };
  const failed = await runInvocationAsync({ run, args: invocation.args, session, codexConfig, workspace });
  if (failed !== null) return failed;
  return { label: session, workspace, profile: invocation.profile };
}

type InvocationRun = { run: (args: string[]) => Promise<string>; args: string[]; session: string; codexConfig?: () => string | null; workspace: string; };

async function runInvocationAsync({ run, args, session, codexConfig, workspace }: InvocationRun): Promise<{ refusal: string; } | null> {
  try {
    await run(args);
    return null;
  } catch (err) {
    return { refusal: `${startRefusal(session, err, codexConfig)}${await closedNoteAsync(run, workspace)}` };
  }
}

/** The mint for a reviewer's token in `tree`, async: {@link ensureReviewerTokenAsync}, or the reason it cannot be asked when the app is unknown.
 *
 * @param app the reviewer's app identity, or the reason it is unknown
 */
export function reviewerTokenMinterAsync(app: ReviewerApp): (tree: string) => Promise<string | null> {
  return async (tree) => ("unknown" in app ? app.unknown : await ensureReviewerTokenAsync(tree, app.app));
}

/**
 * {@link import("../../reviewer/reviewer-gate-sync.ts").ensureReviewerToken} with the mint run through `realExecAsync`: the token is minted into a scratch directory that is renamed over the old one only when it succeeds,
 * and the key reaches the mint's environment and nothing else's (the mint is given that environment and none of this process's).
 *
 * @param tree the review tree the token is for
 * @param app the app the token is minted for, or null when there is none
 * @param options the clock and the mint script, both with defaults
 * @param options.now the time in milliseconds the token's age is checked against
 * @param options.script the script that mints the token, run with node
 * @returns `null` when the token is good (or there is no app to mint for), else the reason it is not.
 */
export async function ensureReviewerTokenAsync(tree: string, app: AppIdentity | null, { now = Date.now(), script = APP_TOKEN_SCRIPT }: { now?: number; script?: string; } = {}): Promise<string | null> {
  if (app === null) return null;
  const dir = reviewerTokenDir(tree);
  return tokenOrRefusalAsync({ dir, app, now, script });
}

async function tokenOrRefusalAsync({ dir, app, now, script }: { dir: string; app: AppIdentity; now: number; script: string; }): Promise<string | null> {
  try {
    return await refreshTokenAsync({ dir, app, now, script });
  } catch (cause) {
    return tokenCacheRefusal(dir, cause);
  }
}

async function refreshTokenAsync({ dir, app, now, script }: { dir: string; app: AppIdentity; now: number; script: string; }): Promise<string | null> {
  if (!tokenIsStale(dir, now)) return null;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return await mintTokenInto({ dir, app, script });
}

async function mintTokenInto({ dir, app, script }: { dir: string; app: AppIdentity; script: string; }): Promise<string | null> {
  const scratch = mkdtempSync(join(dir, "mint-"));
  try {
    return await mintIntoScratchAsync({ dir, app, script, scratch });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

async function mintIntoScratchAsync({ dir, app, script, scratch }: { dir: string; app: AppIdentity; script: string; scratch: string; }): Promise<string | null> {
  const minted = await realExecAsync(process.execPath, [script, "reviewer"], { timeoutMs: APP_TOKEN_MINT_TIMEOUT_MS, ...exactly(mintEnvironment(app, scratch)) });
  if (minted.status !== 0) return mintRefusal(minted.stderr);
  renameSync(join(scratch, "reviewer.token"), join(dir, "reviewer.token"));
  return null;
}

/** The verdict door run through `realExecAsync`: the door is a script executed directly, with a PATH and a HOME and nothing else of this process's environment. It rejects with `status` and `stderr` on the error, as `runDoor` throws.
 *
 * @param file the verdict door's script, run directly
 * @param args its arguments
 * @param env the variables the door is given, on top of PATH and HOME
 */
export const runDoorAsync: (file: string, args: string[], env: Record<string, string>) => Promise<void> = async (file, args, env) => {
  await runProgram(file, args, exactly({ PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ...env }));
};
