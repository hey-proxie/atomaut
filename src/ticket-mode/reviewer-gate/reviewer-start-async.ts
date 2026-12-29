// @ts-check

/**
 * Only the sequencing of awaited calls is written twice: every pure piece the two forms share is exported from the file it lives in and called by both, and `reviewer-start-async.test.ts` holds each pair to the same program calls, in the same order, and the same answer for a success and for each refusal.
 * The synchronous forms are in `reviewer-gate-sync.ts`.
 */

import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

import { closedNoteAsync, firstLine, herdrRunAsync, openPaneAsync, programFailure } from "../../agents/herdr-agents.ts";
import type { AppIdentity } from "../../host/host-config.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { pnpmCliInvocation } from "../../lib/npm-cli-executable.ts";
import type { ExecOptions } from "../../plugins/manifest.types.ts";
import { realExecAsync } from "../../plugins/real-seams.ts";
import { INSIDE, OUTSIDE } from "../../review/review-trust.ts";
import { runTemporaryName } from "../../test-host/session-temporary.ts";
import { recordRemoval } from "../../worktree/worktree-removal-log.ts";
import type { MemoryFolderPlace } from "../memory-folder/place.types.ts";
import { claudeReviewerEnvironment, prepareClaudeReviewer } from "./claude-reviewer.ts";
import type { LinkResult } from "./index.types.ts";
import { giveRootPackages, ownStoreArguments } from "./own-packages.ts";
import { reviewRefsOf, reviewRepositoryRootOf, reviewTreeLocation } from "./review-checkout.ts";
import type { ReviewRefusal } from "./review-checkout.types.ts";
import type { ReviewDiff } from "./review-diff.types.ts";
import { fetchReviewHead } from "./review-head-fetch.ts";
import { clearedBeforeInstall, installArguments, installFailed, installFinished, uiStepFailed, uiSteps } from "./review-install.ts";
import type { TreeInstallAsync, TreeInstallFacts } from "./review-install.types.ts";
import { linkReviewDependencies, REAL_LINK_FS, unlinkModules } from "./review-links.ts";
import { linkCloneEntries } from "./review-links/clone-entries.ts";
import { keyedPlan, reviewDependencyStep } from "./review-links/dependency-step.ts";
import { withOwnSources } from "./review-links/own-sources.ts";
import { APP_TOKEN_MINT_TIMEOUT_MS, APP_TOKEN_SCRIPT, REVIEW_CHECKOUT_ROOT, reviewCheckoutPath, reviewerTokenDirectory } from "./reviewer-environment.ts";
import type { ReviewerApp } from "./reviewer-environment.types.ts";
import { paneEnvironment, startInvocation } from "./reviewer-invocation.ts";
import type { WorkspaceAgent } from "./reviewer-invocation.types.ts";
import { startRefusal } from "./reviewer-invocation/codex-trust.ts";
import { reviewerToStart } from "./reviewer-invocation/may-start.ts";
import type { CheckoutDependenciesAsync, CheckoutRemoval, DiffAgainstBase, GitAsync, InvocationRun, KeyedDependenciesRequest, KeyedInstallFailure, LinkNote, LoggedRemoval, PaneAgent, PaneSpawn, PlaceCheckoutRequest, PrepareCheckoutRequest, RemovalFailure, RemoveCheckoutRequest, ReviewDiffAnswer, ReviewDiffRequest, ReviewTreeLinkRequest, ScopePane, SpawnAnswer, SpawnOrder, SpawnReviewerOptions, TokenMintRequest, TokenOptions, TokenRefreshRequest, TokenScratchRequest, TreeCheckout, TreeLinking, TreeRemoval, TreeTokenMinter, UiToolingRequest, VerdictDoorRun } from "./reviewer-start-async.types.ts";
import { baseNameRefusal, changedPathsOf, checkoutMismatch, checkoutRefusal, checkoutRefusedBecause, GIT_TIMEOUT_MS, isTokenStale, linkedCheckout, mintedRefusal, mintEnvironment, mintRefusal, OUTSIDE_CHECKOUT_NOTE, removalLine, REVIEW_GIT, reviewDiffRefusal, tokenCacheRefusal, TREE_INSTALL_TIMEOUT_MS, UNCOMMITTED_STATUS, uncommittedPathsIn } from "./reviewer-start-steps.ts";
import type { CheckoutAnswer } from "./reviewer-start-steps.types.ts";



/**
 * The environment options that give a program exactly `environment` and nothing of this process's: what a synchronous spawn given an `env` does, which `realExecAsync` (it lays `env` over this process's) does not.
 * @param environment the only variables the program is given
 */
const exactly = (environment: Record<string, string>): Pick<ExecOptions, "env" | "withoutEnv"> => ({ env: environment, withoutEnv: Object.keys(process.env).filter((name) => !Object.hasOwn(environment, name)) });

/**
 * The one real `git` of the async forms: 30 s, with every `GIT_*` variable of this process taken off (what `sandboxGitEnvironment` does), as the synchronous `defaultGit` runs it.
 *
 * @param command the program to run, `git`
 * @param arguments_ the arguments of the git call
 * @param options the timeout and folder of the call, when given
 */
export const defaultGitAsync: GitAsync = (command, arguments_, options) => runProgram(command, arguments_, { timeoutMs: options?.timeout ?? GIT_TIMEOUT_MS,
  withoutEnv: withoutGitEnvironment(),
  ...(options?.cwd !== undefined && { cwd: options.cwd }) });

/** The variables of this process that `sandboxGitEnvironment` removes (every `GIT_*`), as the names `realExecAsync` takes off a program's environment. */
function withoutGitEnvironment(): string[] {
  const scrubbed = sandboxGitEnvironment();
  return Object.keys(process.env).filter((name) => !Object.hasOwn(scrubbed, name));
}

/**
 * Runs `file` and resolves its stdout, or rejects with {@link programFailure}'s error: the async form of a synchronous file exec.
 * Async, so a program does not hold the board's loop while it runs.
 *
 * @param file the program to run
 * @param arguments_ its arguments
 * @param options how it runs: its timeout, folder and environment
 */
async function runProgram(file: string, arguments_: string[], options: ExecOptions): Promise<string> {
  const answer = await realExecAsync(file, arguments_, options);
  if (answer.status === 0) return answer.stdout;
  throw programFailure(file, arguments_, answer);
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
  PrepareCheckoutRequest & CheckoutDependenciesAsync): Promise<CheckoutAnswer> {
  const path = reviewCheckoutPath(session, root);
  const where = reviewTreeLocation(session, given);
  if ("refusal" in where) return where;
  const { repoRoot, ref: refOf } = where;
  return checkoutOrRefusalAsync({ pr, path, repoRoot, ref: refOf(pr), trust, git, exists, link, expected });
}

async function checkoutOrRefusalAsync(request: TreeCheckout): Promise<CheckoutAnswer> {
  try {
    return await checkoutTreeAsync(request);
  } catch (error) {
    return checkoutRefusal(request.pr, request.path, error);
  }
}

async function checkoutTreeAsync({ pr, path, repoRoot, ref, trust, git, exists, link = linkReviewTreeAsync, expected }: TreeCheckout): Promise<CheckoutAnswer> {
  const unfetched = await fetchReviewHead({ run: (arguments_) => git("git", ["-C", repoRoot, ...arguments_]), pr, ref, expected });
  if (unfetched !== null) return checkoutRefusedBecause(pr, path, unfetched);
  const headOutput = await git("git", ["-C", repoRoot, ...REVIEW_GIT.head(ref)]);
  const head = headOutput.trim();
  const moved = await placeCheckoutAsync({ pr, path, repoRoot, head, git, exists });
  if (moved !== null) return moved;
  if (trust === OUTSIDE) return { path, head, note: OUTSIDE_CHECKOUT_NOTE };
  return linkedCheckout({ pr, path, head }, await link({ path, repoRoot }));
}

async function placeCheckoutAsync({ pr, path, repoRoot, head, git, exists }: PlaceCheckoutRequest): Promise<ReviewRefusal | null> {
  if (exists(path)) await git("git", ["-C", path, ...REVIEW_GIT.detach(head)]);
  else await git("git", ["-C", repoRoot, ...REVIEW_GIT.add(path, head)]);
  const atOutput = await git("git", ["-C", path, ...REVIEW_GIT.at()]);
  const at = atOutput.trim();
  return checkoutMismatch({ pr, path, head, at, present: () => exists(path) });
}

/**
 * THE ASYNC DEPENDENCY STEP OF A REVIEW TREE at `path`, fed from the clone at `repoRoot`: the step the tree's shape picks
 * ({@link reviewDependencyStep}), then the `ui/` package's tooling (A11-459), whichever step it was. `fs` does the linking and `install` every
 * install. THE ASYNC FORM ONLY runs the `ui/` steps: the synchronous start stays off them, since `repointedForReviewer` runs it on the board's
 * thread. A `ui/` step that fails starts the tree with a note.
 */
export async function linkReviewTreeAsync({ path, repoRoot, fs = REAL_LINK_FS, install = defaultInstallAsync }: ReviewTreeLinkRequest): Promise<LinkResult> {
  const linked = await linkRootAsync({ path, repoRoot, fs, install });
  return typeof linked === "string" ? linked : await withUiTooling({ path, fs, install }, linked);
}

/** The root's packages of the tree at `path`: its own, installed with `install`, when the clone at `repoRoot` does not have the ones it pins (`own-packages.ts`, HEY-275), else links into the clone over `fs`. */
async function linkRootAsync({ path, repoRoot, fs, install }: TreeLinking): Promise<LinkResult> {
  unlinkModules(fs, path);
  return await giveRootPackages({ path, repoRoot, install, linkFromClone: () => linkFromCloneAsync({ path, repoRoot, fs, install }) });
}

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
export async function linkKeyedDependenciesAsync({ path, repoRoot, fs, install = defaultInstallAsync }: KeyedDependenciesRequest): Promise<LinkResult> {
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

async function installKeyedAsync(facts: TreeInstallFacts, install: TreeInstallAsync): Promise<KeyedInstallFailure | null> {
  try {
    await install({ cwd: facts.path, args: installArguments(facts.fs, facts.path) });
    return null;
  } catch (error) {
    return { answer: installFailed(facts, error) };
  }
}

/** Runs the `ui/` steps of the tree at `path` (read through `fs`) with `install`, and answers `linked` with the note of the first that failed. */
async function withUiTooling({ path, fs, install }: UiToolingRequest, linked: null | LinkNote): Promise<LinkResult> {
  const steps = uiSteps(fs, path, ownStoreArguments(path));
  for (const step of steps) {
    const failed = await uiStepNote(install, step);
    if (failed !== null) return linked === null ? failed : { note: `${linked.note} ${failed.note}` };
  }
  return linked;
}

/** Runs one `ui/` `step` with `install`: `null`, or the note that says it failed. */
async function uiStepNote(install: TreeInstallAsync, step: ReturnType<typeof uiSteps>[number]): Promise<LinkNote | null> {
  try {
    await install(step);
    return null;
  } catch (error) {
    return uiStepFailed(step, error);
  }
}

/**
 * THE PULL REQUEST'S OWN DIFF, worked out by the tick (A11-375): pull request `pr`'s `base` is fetched by name into its private base ref, and `head` is diffed against its merge base with that, which is the
 * file list the code host shows for the pull request. The reviewer is told this list and does not work it out: its sandbox cannot fetch, so its `origin/<base>` is whatever the clone last fetched, and against
 * a stale one a branch that merged a newer `main` (agent-org#1970), or branched from one (a11ign#5755), carries every other ticket's files `main` gained since.
 * NO FALLBACK: no base name, a fetch that fails or no merge base is a refusal, and never a diff against the clone's `origin/<base>`. It runs through `git` in the repository `session`'s checkout is made in,
 * or in `given` when a caller names one.
 */
export async function reviewDiffAsync({ pr, session, base, head, git = defaultGitAsync, repoRoot: given }: ReviewDiffRequest): Promise<ReviewDiffAnswer> {
  const where = baseNameRefusal(pr, base) ?? reviewTreeLocation(session, given);
  if ("refusal" in where) return where;
  return diffOrRefusal({ git, repoRoot: where.repoRoot, ref: where.baseRef(pr), base, head }, pr);
}

/** {@link diffAgainstFetchedBase} for `where`, or the refusal for pull request `pr` naming why a git call of it threw. */
async function diffOrRefusal(where: Parameters<typeof diffAgainstFetchedBase>[0], pr: number): Promise<ReviewDiffAnswer> {
  try {
    return await diffAgainstFetchedBase(where);
  } catch (error) {
    return reviewDiffRefusal(pr, where.base, error);
  }
}

/** Fetches `base` into `ref` in `repoRoot`, then answers what `head` changes since its merge base with that: every call through `git`, which rejects when one fails. */
async function diffAgainstFetchedBase({ git, repoRoot, ref, base, head }: DiffAgainstBase): Promise<ReviewDiff> {
  await git("git", ["-C", repoRoot, ...REVIEW_GIT.fetchBranch(base, ref)]);
  const baseTipOutput = await git("git", ["-C", repoRoot, ...REVIEW_GIT.head(ref)]);
  const baseTip = baseTipOutput.trim();
  const mergeBaseOutput = await git("git", ["-C", repoRoot, ...REVIEW_GIT.mergeBase(ref, head)]);
  const mergeBase = mergeBaseOutput.trim();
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
  RemoveCheckoutRequest & CheckoutDependenciesAsync): Promise<string | null> {
  const path = reviewCheckoutPath(session, root);
  const where = given === undefined ? reviewRepositoryRootOf(session) : { repoRoot: given };
  if ("refusal" in where) return `could not remove ${path} (${where.refusal})`;
  const { repoRoot } = where;
  return removeOrReasonAsync({ pr, path, session, key, git, exists, repoRoot, record });
}

async function removeOrReasonAsync(request: TreeRemoval): Promise<string | null> {
  try {
    return await removeTreeAsync(request);
  } catch (error) {
    return `could not remove ${request.path} (${firstLine(error)})`;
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
async function removeLoggedCheckoutAsync({ path, session, git, repoRoot, record }: LoggedRemoval): Promise<void> {
  const line = removalLine(path, session);
  record({ ...line, event: "removing" });
  const failure = await removeCheckoutOrCauseAsync({ path, git, repoRoot });
  if (failure !== null) {
    record({ ...line, event: "failed", detail: firstLine(failure.cause) });
    throw failure.cause;
  }
  record({ ...line, event: "removed" });
}

async function removeCheckoutOrCauseAsync({ path, git, repoRoot }: CheckoutRemoval): Promise<RemovalFailure | null> {
  try {
    await git("git", ["-C", repoRoot, ...REVIEW_GIT.remove(path)]);
    return null;
  } catch (error) {
    return { cause: error };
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
 * @param options.memoryFolders the memory folders' place (HEY-487), of which an inside reviewer gets one
 * @param options.registry the reviewer entries the config holds, by session
 * @param options.codexConfig reads the Codex config, or null when there is none
 * @param options.token mints the reviewer's token in a tree; answers why it could not be made, or null when it is in the tree
 * @param options.claudeReady checks, for a review on Claude Code (HEY-397), that its sandbox works and trusts the tree; answers why it cannot, or null
 * @param options.searchHook gives the reviewer its refusal of a wide search (HEY-482); none when absent
 * @param options.scopePane puts the opened pane in its scope before the agent starts (HEY-553); none when absent
 */
export async function spawnReviewerAsync(order: SpawnOrder, agents: WorkspaceAgent[],
  { run = herdrRunAsync, env, cwd, registry, codexConfig, token, tmpBase, memoryFolders, claudeReady = prepareClaudeReviewer, searchHook, scopePane }: SpawnReviewerOptions): Promise<SpawnAnswer> {
  const start = reviewerToStart(order, agents, registry);
  if ("refusal" in start) return start;
  const unready = order.engine === "claude" ? await claudeReady(cwd) : null;
  if (unready !== null) return { refusal: `no reviewer spawn for "${start.session}": ${unready}` };
  return spawnPaneAsync({ order, session: start.session, run, env, cwd, tmpBase, memoryFolders, codexConfig, token, searchHook, scopePane });
}

async function spawnPaneAsync({ order, session, run, env, cwd, tmpBase, memoryFolders, codexConfig, token, searchHook, scopePane }: PaneSpawn): Promise<SpawnAnswer> {
  const minted = token === undefined || order.trust === OUTSIDE ? null : await token(cwd);
  if (minted !== null) return mintedRefusal(session, minted);
  const claude = order.engine === "claude" ? claudeReviewerEnvironment({ checkout: cwd, hidden: order.hidden }) : {};
  const memory = writableMemory(order.trust, memoryFolders);
  const pane = await openPaneAsync(run, session, { env: { ...paneEnvironment(session, order.trust, { env, cwd, tmpBase }), ...claude }, cwd: cwd, tmpBase, ...(memory !== undefined && { memory }) });
  if ("refusal" in pane) return pane;
  await scopeBeforeStart(scopePane, session, pane.pane);
  const hook = await searchHook?.({ engine: order.engine ?? "codex", checkout: cwd, session });
  return startPaneAgentAsync({ order: { ...order, searchHook: hook, memoryFolder: madeMemoryFolder(memory, session) }, session, run, codexConfig, pane: pane.pane, workspace: pane.workspace });
}

/**
 * Put the opened pane in its scope before anything starts in it, so that all the agent starts is charged to the reviewer and not to herdr (HEY-553). A scope that cannot be made never stops a review: the sweep tries again.
 * @param scopePane what scopes the pane, or undefined for a caller that scopes none
 * @param session the reviewer's session, which names its scope
 * @param pane the opened pane
 */
async function scopeBeforeStart(scopePane: ScopePane | undefined, session: string, pane: string): Promise<void> {
  try {
    await scopePane?.(session, pane);
  } catch (error) {
    process.stderr.write(`${session}: run scope not made (${firstLine(error)}); the run is not in a scope\n`);
  }
}

/**
 * The place of a reviewer's memory folder: none for an outside one, whose sandbox writes nothing.
 * @param trust whether the pull request is inside the org or outside it
 * @param place the memory folders' place
 */
function writableMemory(trust: SpawnOrder["trust"], place: MemoryFolderPlace | undefined): MemoryFolderPlace | undefined {
  return trust === OUTSIDE ? undefined : place;
}

/**
 * The memory folder the pane of `session` was given, or undefined when it has none.
 * @param place the memory folders' place, for a reviewer that gets one
 * @param session the reviewer's session, which names its folder
 */
function madeMemoryFolder(place: MemoryFolderPlace | undefined, session: string): string | undefined {
  if (place === undefined) return undefined;
  const folder = join(place.base, runTemporaryName(session));
  return existsSync(folder) ? folder : undefined;
}

async function startPaneAgentAsync({ order, session, run, codexConfig, pane, workspace }: PaneAgent): Promise<SpawnAnswer> {
  const invocation = startInvocation(order, session, pane);
  if ("refusal" in invocation) return { refusal: `${invocation.refusal}${await closedNoteAsync(run, workspace)}` };
  const failed = await runInvocationAsync({ run, args: invocation.args, session, codexConfig, workspace });
  if (failed !== null) return failed;
  return { label: session, workspace, profile: invocation.profile };
}

async function runInvocationAsync({ run, args, session, codexConfig, workspace }: InvocationRun): Promise<ReviewRefusal | null> {
  try {
    await run(args);
    return null;
  } catch (error) {
    return { refusal: `${startRefusal(session, error, codexConfig)}${await closedNoteAsync(run, workspace)}` };
  }
}

/** The mint for a reviewer's token in `tree`, async: {@link ensureReviewerTokenAsync}, or the reason it cannot be asked when the app is unknown.
 *
 * @param app the reviewer's app identity, or the reason it is unknown
 */
export function reviewerTokenMinterAsync(app: ReviewerApp): TreeTokenMinter {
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
export async function ensureReviewerTokenAsync(tree: string, app: AppIdentity | null, { now = Date.now(), script = APP_TOKEN_SCRIPT }: TokenOptions = {}): Promise<string | null> {
  if (app === null) return null;
  const directory = reviewerTokenDirectory(tree);
  return tokenOrRefusalAsync({ dir: directory, app, now, script });
}

async function tokenOrRefusalAsync({ dir, app, now, script }: TokenRefreshRequest): Promise<string | null> {
  try {
    return await refreshTokenAsync({ dir, app, now, script });
  } catch (error) {
    return tokenCacheRefusal(dir, error);
  }
}

async function refreshTokenAsync({ dir, app, now, script }: TokenRefreshRequest): Promise<string | null> {
  if (!isTokenStale(dir, now)) return null;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return await mintTokenInto({ dir, app, script });
}

async function mintTokenInto({ dir, app, script }: TokenMintRequest): Promise<string | null> {
  const scratch = mkdtempSync(join(dir, "mint-"));
  try {
    return await mintIntoScratchAsync({ dir, app, script, scratch });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

async function mintIntoScratchAsync({ dir, app, script, scratch }: TokenScratchRequest): Promise<string | null> {
  const minted = await realExecAsync(process.execPath, [script, "reviewer"], { timeoutMs: APP_TOKEN_MINT_TIMEOUT_MS, ...exactly(mintEnvironment(app, scratch)) });
  if (minted.status !== 0) return mintRefusal(minted.stderr || "no reason was given");
  renameSync(join(scratch, "reviewer.token"), join(dir, "reviewer.token"));
  return null;
}

/** The verdict door run through `realExecAsync`: the door is a script executed directly, with a PATH and a HOME and nothing else of this process's environment. It rejects with `status` and `stderr` on the error, as `runDoor` throws.
 *
 * @param file the verdict door's script, run directly
 * @param arguments_ its arguments
 * @param environment the variables the door is given, on top of PATH and HOME
 */
export const runDoorAsync: VerdictDoorRun = async (file, arguments_, environment) => {
  await runProgram(file, arguments_, exactly({ PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ...environment }));
};
