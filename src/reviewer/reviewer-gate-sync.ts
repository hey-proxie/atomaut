/**
 * The synchronous forms of the reviewer gate's steps (HEY-91): the reviewer's token, its tree, the tree's dependencies, re-pointing and removal.
 *
 * `ReviewerGate` (`plugins/manifest.ts`) declares these. The reviewer port makes no synchronous spawn: it calls the async forms of
 * `ticket-mode/reviewer-gate/`. They are here, and not in that folder, because a synchronous spawn or herdr call is refused under `src/ticket-mode/` (A11-433).
 *
 * What touches the disk or runs a program is here. The steps that only drive what they are handed, and starting a reviewer in its pane, are in `reviewer-gate-sync/`.
 *
 * @module
 */

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

import { firstLine } from "../agents/herdr-agents.ts";
import type { AppIdentity } from "../host/host-config.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { pnpmCliInvocation } from "../lib/npm-cli-executable.ts";
import { reviewerInstance } from "../review/review-attribution/reviewer-instance.ts";
import { INSIDE } from "../review/review-trust.ts";
import type { LinkResult, TreeAndClone } from "../ticket-mode/reviewer-gate/index.types.ts";
import { codeRepositoryOf } from "../ticket-mode/reviewer-gate/repository-scopes.ts";
import { reviewRepositoryRootOf, reviewTreeLocation } from "../ticket-mode/reviewer-gate/review-checkout.ts";
import type { CheckoutDependencies } from "../ticket-mode/reviewer-gate/review-checkout.types.ts";
import type { TreeInstall } from "../ticket-mode/reviewer-gate/review-install.types.ts";
import { keyedPlan, linkCloneEntries, linkReviewDependencies, REAL_LINK_FS, reviewDependencyStep, unlinkModules, withOwnSources } from "../ticket-mode/reviewer-gate/review-links.ts";
import { APP_TOKEN_MINT_TIMEOUT_MS, APP_TOKEN_SCRIPT, REVIEW_CHECKOUT_ROOT, reviewCheckoutPath, reviewerTokenDirectory } from "../ticket-mode/reviewer-gate/reviewer-environment.ts";
import type { ReviewerApp } from "../ticket-mode/reviewer-gate/reviewer-environment.types.ts";
import { checkoutRefusal, GIT_TIMEOUT_MS, isTokenStale, mintEnvironment, mintRefusal, tokenCacheRefusal, TREE_INSTALL_TIMEOUT_MS, UNCOMMITTED_STATUS, uncommittedPathsIn } from "../ticket-mode/reviewer-gate/reviewer-start-steps.ts";
import { recordRemoval } from "../worktree/worktree-removal-log.ts";
import type { GitRunner, InstanceRef, KeyedLinkInputs, MintRequest, PrepareCheckoutInputs, PromptText, RemoveCheckoutInputs, ReviewerDelivery, ScratchMintRequest, TokenMinter, TokenOptions, TokenRequest, TreeSource } from "./reviewer-gate-sync.types.ts";
import { prepareCheckout } from "./reviewer-gate-sync/checkout-steps.ts";
import type { CheckoutFacts, CheckoutOutcome, RefusalOutcome } from "./reviewer-gate-sync/checkout-steps.types.ts";
import { removeTreeAndRefs } from "./reviewer-gate-sync/removal-steps.ts";
import type { RemoveFacts } from "./reviewer-gate-sync/removal-steps.types.ts";
import { installIntoTree } from "./reviewer-gate-sync/tree-install.ts";

/**
 * The mint for a reviewer's token in `tree`: {@link ensureReviewerToken}, or the reason it cannot be asked when the app is unknown.
 * @param app the reviewer's app, or the reason it is unknown
 */
export function reviewerTokenMinter(app: ReviewerApp): TokenMinter {
  return (tree) => ("unknown" in app ? app.unknown : ensureReviewerToken(tree, app.app));
}

/**
 * Make sure the reviewer's token in `tree` lasts past `REVIEWER_TOKEN_REFRESH_SECONDS`, minting one when it does not. The minter writes into a
 * SCRATCH directory that is renamed over the token only when it succeeds, so a failed refresh keeps the token there is. Its key is passed to the
 * minter's environment and to nothing else: the reviewer's environment names the token directory and never the key.
 * A filesystem failure in the cache (a checkout that is a file, a read-only disk) is a named reason too, not a throw: the tick must not die on it.
 * @param tree the tree whose token is checked
 * @param app the app the token is minted for, or `null` when there is none to mint for
 * @param options the time the token's age is measured at, the minter script and how it is started
 * @param options.now the time the token's age is measured at, in milliseconds
 * @param options.script the minter script the token is minted by
 * @param options.spawn starts the minter, the real `spawnSync` unless a test hands another
 * @returns `null` when the token is good (or there is no app to mint for), else the reason it is not, for the caller to say.
 */
export function ensureReviewerToken(tree: string, app: AppIdentity | null, { now = Date.now(), script = APP_TOKEN_SCRIPT, spawn = spawnSync }: TokenOptions = {}): string | null {
  if (app === null) return null;
  return mintIfStaleOrRefuse({ tree, app, now, script, spawn });
}

function mintIfStaleOrRefuse({ tree, app, now, script, spawn }: TokenRequest): string | null {
  const directory = reviewerTokenDirectory(tree);
  try {
    return mintIfStale({ app, dir: directory, now, script, spawn });
  } catch (error) {
    return tokenCacheRefusal(directory, error);
  }
}

function mintIfStale({ app, dir, now, script, spawn }: MintRequest): string | null {
  if (!isTokenStale(dir, now)) return null;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const scratch = mkdtempSync(join(dir, "mint-"));
  return mintInScratch({ app, dir, scratch, script, spawn });
}

function mintInScratch({ app, dir, scratch, script, spawn }: ScratchMintRequest): string | null {
  try {
    return writeMintedToken({ app, dir, scratch, script, spawn });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function writeMintedToken({ app, dir, scratch, script, spawn }: ScratchMintRequest): string | null {
  const minted = spawn(process.execPath, [script, "reviewer"], { encoding: "utf8", timeout: APP_TOKEN_MINT_TIMEOUT_MS, stdio: ["ignore", "ignore", "pipe"], env: mintEnvironment(app, scratch) });
  if (minted.status !== 0) return mintRefusal(minted.stderr || (minted.error === undefined ? "no reason was given" : firstLine(minted.error)));
  renameSync(join(scratch, "reviewer.token"), join(dir, "reviewer.token"));
  return null;
}

/** The one real install: `pnpm` with `args` in `cwd`, which throws on a non-zero exit with the child's stderr on the error. */
const defaultInstall: TreeInstall = ({ cwd, args }) => {
  const pnpm = pnpmCliInvocation(args);
  execFileSync(pnpm.command, pnpm.args, { cwd, encoding: "utf8", stdio: "pipe", timeout: TREE_INSTALL_TIMEOUT_MS });
};

/**
 * REMOVE `session`'s tree and its private ref, and answer `null` when nothing is left, or WHY it could not.
 * The counterpart of {@link prepareReviewCheckout}, called when the instance is ended (#2401, Done-when 7): a tree
 * that outlives its pull request is the leak #2163 measured, and this row must not add instances of it.
 * A tree that is already gone is done, not an error.
 * A keyed tree (#2969) is a worktree of its CLONE, so it is removed from there: the primary's `git worktree remove` would not know it.
 * @param options the instance to remove, and the dependencies the removal runs with
 * @param options.pr the pull request whose private refs are dropped
 * @param options.session the reviewer instance whose tree is removed
 * @param options.key the declared key of a keyed instance, `""` when there is none
 * @param options.git runs a git command, and throws when it fails
 * @param options.exists whether a path is there
 * @param options.root the directory the review checkouts are made in
 * @param options.repoRoot the repository root to remove from, when the caller names one
 * @param options.record writes a line to the removal log
 */
export function removeReviewCheckout({ pr, session, key = "", git = defaultGit, exists = existsSync,
  root = REVIEW_CHECKOUT_ROOT, repoRoot: given, record = recordRemoval }: RemoveCheckoutInputs & CheckoutDependencies): string | null {
  const path = reviewCheckoutPath(session, root);
  const where = given === undefined ? reviewRepositoryRootOf(session) : { repoRoot: given };
  if ("refusal" in where) return `could not remove ${path} (${where.refusal})`;
  return removeOrRefuse({ path, session, pr, key, git, exists, repoRoot: where.repoRoot, record });
}

function removeOrRefuse(facts: RemoveFacts): string | null {
  try {
    return removeTreeAndRefs(facts);
  } catch (error) {
    return `could not remove ${facts.path} (${firstLine(error)})`;
  }
}

/**
 * THE TEXT FOR A LIVE REVIEWER, WITH ITS TREE RE-POINTED FIRST (#2771). `reviewerTarget` re-points a tree only for an order
 * whose cause the tick generates, and that cause's key bakes in the head it was made at, so it is offered once per pull request:
 * a `reviewer-<n>` already awaiting its verdict was never re-pointed by the second push, and the only path an author is told to
 * use after one (`prompt:session`, a re-prompt or a queued handoff) carried prose alone. Measured on `reviewer-2754`: its tree
 * stayed at the first head while the pull request moved through two more, and its verdict headers named heads its tree was not at.
 *
 * SO EVERY DELIVERY TO A REVIEWER INSTANCE ASKS FOR IT, from the two places one is typed -- `targetFor` for the tick (an order
 * about the instance's own pull request whose cause is not a reviewer cause) and `promptOrQueue` for a direct prompt -- and it is
 * asked when the text is DELIVERED, never when it is written, so a reviewer mid-turn does not have its files switched under a
 * running Acceptance. A QUEUED `prompt:session` order reaches `targetFor`'s re-point too (#3031): `reviewerMismatch` used to refuse it first,
 * because a handoff's cause key names no pull request, and the tick never delivered one to a reviewer.
 *
 * A REFUSAL DOES NOT SWALLOW THE ORDER: the author's words may exist nowhere else. The text says instead that the tree may be
 * STALE and how to tell, because the verdict header a reviewer writes from the network names the true head and is exactly what
 * makes a stale tree look fine. A session that is no instance of a repository the project DECLARES is returned unchanged: nothing
 * is fetched for it, because no tree of it was ever made (#2991: a KEYED instance of a declared key IS re-pointed, from its clone
 * into its keyed ref, and a declared key whose clone the host does not name gets the refusal text, not silence).
 * @param order the session and the prompt of the delivery
 * @param order.session the session the delivery is for
 * @param order.prompt the text being delivered
 * @param checkout the review checkout's dependencies, each defaulted
 */
export function repointedForReviewer(order: ReviewerDelivery, checkout: CheckoutDependencies = {}): PromptText {
  const instance = reviewerInstance(order.session);
  if (isNotRepointedFor(instance)) return { prompt: order.prompt };
  const pr = instance.number;
  const prepared = prepareReviewCheckout({ pr, session: order.session, ...checkout });
  if ("refusal" in prepared) {
    return { prompt: `${order.prompt}\n\nYOUR CHECKOUT WAS NOT RE-POINTED (${prepared.refusal}). It may be at an OLDER head than `
      + "the pull request: run `git rev-parse HEAD` in it and compare with the head your verdict will name before you trust a run there." };
  }
  return { prompt: `${order.prompt}\n\nYour checkout of #${pr}, \`${prepared.path}\`, has just been re-pointed to the pull request's `
    + `current head \`${prepared.head.slice(0, 8)}\`.` };
}

/**
 * Whether the session names no instance of a repository the project declares, so that no tree is re-pointed for
 * it: no instance at all, or a keyed instance whose clone the host does not name.
 * @param instance the session's reviewer instance, when it names one
 * @returns whether no re-pointing is owed
 */
function isNotRepointedFor(instance: InstanceRef | null): instance is null {
  return instance === null || (instance.key !== "" && codeRepositoryOf(instance.key) === null);
}

/**
 * PREPARE `session`'s tree at pull request `pr`'s CURRENT head, and return where it is -- or say why not.
 * DONE BY THE TICK, NEVER BY THE REVIEWER: measured 2026-09-24 with `codex sandbox` under the reviewer's own policy
 * (`workspace-write`, `/tmp` writable, network on), `git checkout` and `git fetch` are refused with `Read-only file
 * system` in BOTH a shallow clone and a linked worktree, because codex protects `.git`; reading (`log`, `diff`,
 * `show`, `status`) and writing files in the tree work in both. So the kind was chosen on what else differs: a
 * linked worktree adds no second object store (30 MB against 40 MB) and can be removed in one command.
 *
 * SO A CHECKOUT THAT DOES NOT EXIST IS A REFUSAL, and the order is not sent: an order that names a path the
 * reviewer cannot find is a review of nothing. The same call re-points an existing tree at a new head, which is
 * how the one instance follows every head-changing push.
 *
 * AND A TREE WITH NO DEPENDENCIES IS A REFUSAL TOO (#2498): the last step is {@link linkShapedDependencies}, so a tree
 * the order names is one whose Acceptance can run. It stays where it is on a refusal and the next tick retries.
 *
 * #2969: FOR A KEYED INSTANCE the repository is its declared CLONE, `reviewCloneOf`'s in `review-checkout.ts`, so `origin` is THAT repository's and the ref
 * is the keyed one `reviewRef` names. A keyed instance with no declared clone is a refusal, never the primary's tree. An explicit
 * `repoRoot` wins, as it always did, so a test names its own.
 * `worktree add` makes the missing parents of `path`, so the first tree needs no directory made for it.
 * #1311: AN OUTSIDE TREE GETS NO DEPENDENCIES. `linkDependencies` puts the host's `node_modules` under the tree, and a stranger's pull request
 * has no business being run against them: the outside reviewer reads the text and runs nothing, so nothing here is linked for it.
 * @param options the pull request, the reviewer's session, and the dependencies the checkout is made with
 * @param options.pr the pull request whose head the tree is pointed at
 * @param options.session the reviewer's session, whose tree this prepares
 * @param options.trust whether the pull request is inside the org; an outside one gets no dependencies
 * @param options.git runs a git command, and throws when it fails
 * @param options.exists whether a path is there
 * @param options.root the directory the review checkouts are made in
 * @param options.repoRoot the repository root to use, in place of the session's own
 * @param options.link the dependency step to run, in place of the one the tree's shape picks
 */
export function prepareReviewCheckout({ pr, session, trust = INSIDE, git = defaultGit, exists = existsSync, root = REVIEW_CHECKOUT_ROOT,
  repoRoot: given, link }: PrepareCheckoutInputs & CheckoutDependencies): CheckoutOutcome {
  const path = reviewCheckoutPath(session, root);
  const where = reviewTreeSource(session, given, link);
  if ("refusal" in where) return where;
  const { repoRoot, ref: refOf, linkDependencies } = where;
  const ref = refOf(pr);
  return checkoutOrRefuse({ pr, path, repoRoot, ref, trust, git, exists, linkDependencies });
}

function checkoutOrRefuse(facts: CheckoutFacts): CheckoutOutcome {
  try {
    return prepareCheckout(facts);
  } catch (error) {
    return checkoutRefusal(facts.pr, facts.path, error);
  }
}

/**
 * WHERE `session`'s tree comes from and how it is made ready: the repository root (an explicit one wins, as it always did), the private
 * ref a pull request's head is fetched into (keyed for a keyed instance), and the dependency step, which follows the tree's shape and
 * not the key -- or why no tree can be made.
 * @param session the reviewer's session, whose tree is located
 * @param given the repository root to use, when the caller names one
 * @param link the dependency step a caller supplies, in place of the one the tree's shape picks
 */
function reviewTreeSource(session: string, given: string | undefined, link: CheckoutDependencies["link"] = linkShapedDependencies): TreeSource | RefusalOutcome {
  const where = reviewTreeLocation(session, given);
  if ("refusal" in where) return where;
  return { repoRoot: where.repoRoot, ref: where.ref, linkDependencies: link };
}

/** The synchronous dependency step of a review tree: the one {@link reviewDependencyStep} picks for `where`, then {@link withOwnSources}. */
export function linkShapedDependencies(where: TreeAndClone): LinkResult {
  unlinkModules(REAL_LINK_FS, where.path);
  const link = reviewDependencyStep(REAL_LINK_FS, where) === "hybrid" ? linkReviewDependencies : linkKeyedDependencies;
  return withOwnSources(REAL_LINK_FS, where, link(where));
}

/**
 * A tree on the KEYED step ({@link reviewDependencyStep} says which) takes its dependencies from the repository's own clone, and the tree's own
 * `package.json` says which. A keyed repository declares its own (`a11ign/agent-org`'s `devDependencies` are the three CI installs), so this is not {@link linkReviewDependencies}'s
 * hybrid link of `packages/*`: a clone that HAS every declared package is linked the plain way -- every entry, nothing of this tree's own
 * replaced -- and a declared package the clone lacks is installed into the TREE ({@link installIntoTree}), or REFUSED naming it and the command
 * that supplies it (#3110: a reviewer whose tests run under `node --import tsx` died on `ERR_MODULE_NOT_FOUND` because a clone with no
 * `node_modules` read as "nothing to link, nothing wrong"; #3386: a clone's one install goes stale on the next dependency change, and each
 * such change cost a reviewer until a person repaired it). The tree's manifest and not the clone's, because the tree is the pull request's head:
 * a pull request that adds a dependency is the one a clone from before it cannot review. A repository that declares nothing needs no `node_modules`.
 * THE CLONE IS NEVER WRITTEN: the objection to the tick fetching from a registry was to a clone every reviewer shares, and the tree is not one.
 * @param options the tree, its repository, and the file system and install step, which default to the real ones
 * @param options.path the tree the dependencies are linked into
 * @param options.repoRoot the repository whose clone supplies them
 * @param options.fs the file system the links are made with
 * @param options.install installs the tree's own packages, when the clone lacks some
 */
export function linkKeyedDependencies({ path, repoRoot, fs = REAL_LINK_FS, install = defaultInstall }: KeyedLinkInputs): LinkResult {
  const plan = keyedPlan(fs, path, repoRoot);
  if ("answer" in plan) return plan.answer;
  if (plan.missing.length > 0) return installIntoTree({ fs, path, repoRoot, declared: plan.names, missing: plan.missing, install });
  return linkCloneEntries({ fs, path, modules: plan.modules });
}

export const defaultGit: GitRunner = (command, arguments_, options) =>
  execFileSync(command, arguments_, { encoding: "utf8", timeout: GIT_TIMEOUT_MS, ...options, env: sandboxGitEnvironment() });

/**
 * The paths a review checkout has uncommitted changes in, as `git status --porcelain` names them: the tree's own changes, and each untracked path it holds.
 * It throws when git cannot read the tree, so a caller that removes a tree never removes one it could not inspect.
 * @param path the review checkout to inspect
 * @param git runs a git command, defaulting to the real one
 */
export function uncommittedPathsOf(path: string, git: GitRunner = defaultGit): string[] {
  return uncommittedPathsIn(git("git", ["-C", path, ...UNCOMMITTED_STATUS]));
}
