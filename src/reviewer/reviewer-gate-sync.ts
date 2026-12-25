/**
 * The synchronous forms of the reviewer gate's steps (HEY-91).
 *
 * Row mode (`wake.ts`) starts and ends its reviewers through these, and `ReviewerGate` (`plugins/manifest.ts`) still declares them. The reviewer port makes no synchronous spawn: it calls the async forms of
 * `ticket-mode/reviewer-gate/`. They are here, and not in that folder, because a synchronous spawn or herdr call is refused under `src/ticket-mode/` (A11-433).
 *
 * @module
 */

import { type ReviewerApp, APP_TOKEN_SCRIPT, reviewerTokenDir, APP_TOKEN_MINT_TIMEOUT_MS, REVIEW_CHECKOUT_ROOT, reviewCheckoutPath } from "../ticket-mode/reviewer-gate/reviewer-environment.ts";
import type { AppIdentity } from "../host/host-config.ts";
import { tokenIsStale, mintEnvironment, mintRefusal, tokenCacheRefusal, TREE_INSTALL_TIMEOUT_MS, REVIEW_GIT, removalLine, checkoutMismatch, OUTSIDE_CHECKOUT_NOTE, linkedCheckout, checkoutRefusal, mintedRefusal, GIT_TIMEOUT_MS, uncommittedPathsIn, UNCOMMITTED_STATUS } from "../ticket-mode/reviewer-gate/reviewer-start-steps.ts";
import { mkdirSync, mkdtempSync, renameSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { spawnSync, execFileSync, type SpawnSyncOptionsWithStringEncoding, type SpawnSyncReturns } from "node:child_process";
import { type TreeInstall, type TreeInstallFacts, clearedBeforeInstall, installArgs, installFailed, installFinished } from "../ticket-mode/reviewer-gate/review-install.ts";
import { pnpmCliInvocation } from "../lib/npm-cli-executable.ts";
import { recordRemoval } from "../worktree/worktree-removal-log.ts";
import { type CheckoutDeps, reviewRepoRootOf, reviewRefsOf, reviewTreeLocation } from "../ticket-mode/reviewer-gate/review-checkout.ts";
import { firstLine, openPane, closedNote, herdrRun } from "../agents/herdr-agents.ts";
import { INSIDE, type ReviewTrust, OUTSIDE } from "../review/review-trust.ts";
import { type TreeAndClone, type LinkResult, unlinkModules, REAL_LINK_FS, reviewDependencyStep, linkReviewDependencies, withOwnSources, type LinkFs, linkCloneEntries, keyedPlan } from "../ticket-mode/reviewer-gate/review-links.ts";
import type { Depth } from "../review/review-depth.ts";
import { type ReviewerEntry, reviewerToStart, paneEnvironment, startInvocation, startRefusal } from "../ticket-mode/reviewer-gate/reviewer-invocation.ts";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { reviewerInstance } from "../review/review-attribution.ts";
import { codeRepositoryOf } from "../ticket-mode/reviewer-gate/repository-scopes.ts";

/**
 * The mint for a reviewer's token in `tree`: {@link ensureReviewerToken}, or the reason it cannot be asked when the app is unknown.
 * @param app the reviewer's app, or the reason it is unknown
 */
export function reviewerTokenMinter(app: ReviewerApp): (tree: string) => string | null {
  return (tree) => ("unknown" in app ? app.unknown : ensureReviewerToken(tree, app.app));
}

/** What the mint asks of `spawnSync` to run the minter: a test hands one that answers in its own process. */
export type MintSpawn = (file: string, args: string[], options: SpawnSyncOptionsWithStringEncoding) => Pick<SpawnSyncReturns<string>, "status" | "stderr" | "error">;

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
export function ensureReviewerToken(tree: string, app: AppIdentity | null, { now = Date.now(), script = APP_TOKEN_SCRIPT, spawn = spawnSync }: { now?: number, script?: string, spawn?: MintSpawn } = {}): string | null {
  if (app === null) return null;
  return mintIfStaleOrRefuse({ tree, app, now, script, spawn });
}

function mintIfStaleOrRefuse({ tree, app, now, script, spawn }: { spawn: MintSpawn; tree: string; app: AppIdentity; now: number; script: string; }): string | null {
  const dir = reviewerTokenDir(tree);
  try {
    return mintIfStale({ app, dir, now, script, spawn });
  } catch (cause) {
    return tokenCacheRefusal(dir, cause);
  }
}

function mintIfStale({ app, dir, now, script, spawn }: { spawn: MintSpawn; app: AppIdentity; dir: string; now: number; script: string; }): string | null {
  if (!tokenIsStale(dir, now)) return null;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const scratch = mkdtempSync(join(dir, "mint-"));
  return mintInScratch({ app, dir, scratch, script, spawn });
}

function mintInScratch({ app, dir, scratch, script, spawn }: { spawn: MintSpawn; app: AppIdentity; dir: string; scratch: string; script: string; }): string | null {
  try {
    return writeMintedToken({ app, dir, scratch, script, spawn });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function writeMintedToken({ app, dir, scratch, script, spawn }: { spawn: MintSpawn; app: AppIdentity; dir: string; scratch: string; script: string; }): string | null {
  const minted = spawn(process.execPath, [script, "reviewer"], { encoding: "utf8", timeout: APP_TOKEN_MINT_TIMEOUT_MS, stdio: ["ignore", "ignore", "pipe"], env: mintEnvironment(app, scratch) });
  if (minted.status !== 0) return mintRefusal(minted.stderr || minted.error);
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
  root = REVIEW_CHECKOUT_ROOT, repoRoot: given, record = recordRemoval }: { pr: number; session: string; key?: string; } & CheckoutDeps): string | null {
  const path = reviewCheckoutPath(session, root);
  const where = given === undefined ? reviewRepoRootOf(session) : { repoRoot: given };
  if ("refusal" in where) return `could not remove ${path} (${where.refusal})`;
  return removeOrRefuse({ path, session, pr, key, git, exists, repoRoot: where.repoRoot, record });
}

type RemoveFacts = {
  path: string; session: string; pr: number; key: string; git: NonNullable<CheckoutDeps["git"]>;
  exists: NonNullable<CheckoutDeps["exists"]>; repoRoot: string; record: typeof recordRemoval;
};

function removeOrRefuse(facts: RemoveFacts): string | null {
  try {
    return removeTreeAndRefs(facts);
  } catch (err) {
    return `could not remove ${facts.path} (${firstLine(err)})`;
  }
}

function removeTreeAndRefs({ path, session, pr, key, git, exists, repoRoot, record }: RemoveFacts): string | null {
  if (exists(path)) removeLoggedCheckout({ path, session, git, repoRoot, record });
  if (exists(path)) return `${path} is still there after \`git worktree remove\``;
  for (const ref of reviewRefsOf(pr, key)) git("git", ["-C", repoRoot, ...REVIEW_GIT.dropRef(ref)]);
  return null;
}

/**
 * #2827: {@link removeReviewCheckout}'s one `git worktree remove`, WITH its line -- `removing` BEFORE the delete, `removed` or
 * `failed` after, in the log #2782 introduced -- so a later session can read who removed a tree. A line that cannot be
 * written is a removal that does not happen (it throws, and the caller reports it): a delete nobody can see is the defect.
 *
 * NO `claimRefusal`, on purpose: a review checkout lives under {@link REVIEW_CHECKOUT_ROOT} and is named for a `reviewer-<n>`
 * instance, which no row claims, so it is never a claimed row's tree and the row's `session:` label has nothing to say here.
 * @param options the tree being removed, and the git and log it is removed with
 * @param options.path the tree being removed
 * @param options.session the reviewer instance whose tree it is
 * @param options.git runs the git command, and throws when it fails
 * @param options.repoRoot the repository the tree is a worktree of
 * @param options.record writes a line to the removal log
 */
function removeLoggedCheckout({ path, session, git, repoRoot, record }: {
        path: string; session: string; git: NonNullable<CheckoutDeps["git"]>; repoRoot: string;
        record: typeof recordRemoval;
    }) {
  const line = removalLine(path, session);
  record({ ...line, event: "removing" });
  removeTreeOrRecord({ path, repoRoot, git, record, line });
  record({ ...line, event: "removed" });
}

function removeTreeOrRecord({ path, repoRoot, git, record, line }: {
  path: string; repoRoot: string; git: NonNullable<CheckoutDeps["git"]>; record: typeof recordRemoval;
  line: ReturnType<typeof removalLine>;
}) {
  try {
    git("git", ["-C", repoRoot, ...REVIEW_GIT.remove(path)]);
  } catch (cause) {
    record({ ...line, event: "failed", detail: firstLine(cause) });
    throw cause;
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
export function repointedForReviewer(order: { session: string; prompt: string; }, checkout: CheckoutDeps = {}): { prompt: string; } {
  const instance = reviewerInstance(order.session);
  if (notRepointedFor(instance)) return { prompt: order.prompt };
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
function notRepointedFor(instance: { key: string; number: number; } | null): instance is null {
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
  repoRoot: given, link }: { pr: number; session: string; trust?: ReviewTrust; } & CheckoutDeps): { path: string; head: string; note?: string; } | { refusal: string; } {
  const path = reviewCheckoutPath(session, root);
  const where = reviewTreeSource(session, given, link);
  if ("refusal" in where) return where;
  const { repoRoot, ref: refOf, linkDependencies } = where;
  const ref = refOf(pr);
  return checkoutOrRefuse({ pr, path, repoRoot, ref, trust, git, exists, linkDependencies });
}

type CheckoutFacts = {
  pr: number; path: string; repoRoot: string; ref: string; trust: ReviewTrust;
  git: NonNullable<CheckoutDeps["git"]>; exists: NonNullable<CheckoutDeps["exists"]>;
  linkDependencies: NonNullable<CheckoutDeps["link"]>;
};

function checkoutOrRefuse(facts: CheckoutFacts): { path: string; head: string; note?: string; } | { refusal: string; } {
  try {
    return prepareCheckout(facts);
  } catch (err) {
    return checkoutRefusal(facts.pr, facts.path, err);
  }
}

function prepareCheckout(facts: CheckoutFacts): { path: string; head: string; note?: string; } | { refusal: string; } {
  const head = fetchPullHead(facts);
  placeTreeAt(facts, head);
  const moved = checkoutMismatch({ pr: facts.pr, path: facts.path, head, at: currentHead(facts), present: () => facts.exists(facts.path) });
  if (moved !== null) return moved;
  if (facts.trust === OUTSIDE) return { path: facts.path, head, note: OUTSIDE_CHECKOUT_NOTE };
  return linkedCheckout({ pr: facts.pr, path: facts.path, head }, facts.linkDependencies({ path: facts.path, repoRoot: facts.repoRoot }));
}

function fetchPullHead({ pr, repoRoot, ref, git }: CheckoutFacts): string {
  git("git", ["-C", repoRoot, ...REVIEW_GIT.fetch(pr, ref)]);
  return git("git", ["-C", repoRoot, ...REVIEW_GIT.head(ref)]).trim();
}

function placeTreeAt({ path, repoRoot, exists, git }: CheckoutFacts, head: string): void {
  if (exists(path)) git("git", ["-C", path, ...REVIEW_GIT.detach(head)]);
  else git("git", ["-C", repoRoot, ...REVIEW_GIT.add(path, head)]);
}

function currentHead({ path, git }: CheckoutFacts): string {
  return git("git", ["-C", path, ...REVIEW_GIT.at()]).trim();
}

/**
 * WHERE `session`'s tree comes from and how it is made ready: the repository root (an explicit one wins, as it always did), the private
 * ref a pull request's head is fetched into (keyed for a keyed instance), and the dependency step, which follows the tree's shape and
 * not the key -- or why no tree can be made.
 * @param session the reviewer's session, whose tree is located
 * @param given the repository root to use, when the caller names one
 * @param link the dependency step a caller supplies, in place of the one the tree's shape picks
 */
function reviewTreeSource(session: string, given: string | undefined, link: CheckoutDeps["link"]): { repoRoot: string; ref: (pr: number) => string; linkDependencies: NonNullable<CheckoutDeps["link"]>; } | { refusal: string; } {
  const where = reviewTreeLocation(session, given);
  if ("refusal" in where) return where;
  return { repoRoot: where.repoRoot, ref: where.ref, linkDependencies: link ?? linkShapedDependencies };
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
export function linkKeyedDependencies({ path, repoRoot, fs = REAL_LINK_FS, install = defaultInstall }: { path: string; repoRoot: string; fs?: LinkFs; install?: TreeInstall; }): LinkResult {
  const plan = keyedPlan(fs, path, repoRoot);
  if ("answer" in plan) return plan.answer;
  if (plan.missing.length > 0) return installIntoTree({ fs, path, repoRoot, declared: plan.names, missing: plan.missing, install });
  return linkCloneEntries({ fs, path, modules: plan.modules });
}

/**
 * SUPPLY WHAT THE CLONE LACKS FROM THE TREE: install the tree's own declared packages into the TREE's `node_modules` and report `null`, or a
 * refusal naming the first line of why it could not, with the hand remedy `review-install.ts` words. The tree is private to one review and is
 * removed with it (`git worktree remove --force`), so nothing a reviewer shares is written and the clone is left as it was. Not a silent
 * link of a partial tree: after the install every declared package must be at `<tree>/node_modules/<name>`.
 * @param options the tree, its repository, the packages it declares and lacks, and the file system and install step
 * @param options.fs the file system the install is checked with
 * @param options.path the tree the packages are installed into
 * @param options.repoRoot the repository the tree is a worktree of
 * @param options.declared the packages the tree declares
 * @param options.missing the declared packages the clone lacks
 * @param options.install runs the install in the tree
 */
function installIntoTree({ fs, path, repoRoot, declared, missing, install }: { fs: LinkFs; path: string; repoRoot: string; declared: string[]; missing: string[]; install: TreeInstall; }): LinkResult {
  const facts = { fs, path, repoRoot, declared, missing };
  const cleared = clearedBeforeInstall(fs, path);
  if (cleared !== null) return cleared;
  const outcome = runTreeInstall(facts, install);
  if (outcome.failed) return installFailed(facts, outcome.error);
  return installFinished(facts);
}

function runTreeInstall(facts: TreeInstallFacts, install: TreeInstall): { failed: false } | { failed: true; error: unknown } {
  try {
    install({ cwd: facts.path, args: installArgs(facts.fs, facts.path) });
    return { failed: false };
  } catch (error) {
    return { failed: true, error };
  }
}

/**
 * Start a reviewer instance for `order.session` -- a workspace labelled with that name, opened IN its checkout, and
 * a codex started in it with the profile of the order's cause -- and return the address it answers to. Its own
 * path beside row mode's `spawnWorker`: no role, no drain, no claim precheck, because a reviewer holds no row.
 *
 * THE ENVIRONMENT IS ALWAYS what `reviewerEnvironment` answers, with `env` laid over it key by key (#2498): a caller's `env` used to REPLACE it,
 * so a caller that named one variable started a pane with no session name and its verdicts posted UNSIGNED.
 *
 *
 * A11-303: A REVIEWER IS GIVEN A PRIVATE `TMPDIR` WHEN THE BOARD GIVES IT A BASE (`tmpBase`, `openPane`). Its acceptance and mutation runs wrote into the host's `/tmp` (884 entries in two hours); the directory is
 * `<tmpBase>/run-t-<session>`, which the board's sweep removes once herdr no longer lists the reviewer. The sandbox lets a codex reviewer write to the directory its `TMPDIR` names, so no `writable_roots` entry is needed.
 *
 * A11-1348: THE TOKEN IS IN THE TREE BEFORE THE PANE OPENS, so the reviewer reads it and never the key. An outside reviewer has no app.
 *
 * @param order the reviewer's order: its session, its cause, and the review's depth and trust
 * @param order.session the reviewer's session, the workspace labelled with that name
 * @param order.cause the order's cause, whose profile the codex is started with
 * @param order.causeKey the order's cause's key
 * @param order.reviewDepth the depth that sets the reviewer's effort; absent, the cause's own profile is what it was
 * @param order.trust whether the reviewer's pull request is inside the org; an outside one has no app
 * @param agents the seats, each with its label and live status
 * @param deps `cwd` is the verified checkout
 * @param deps.run how herdr commands run, defaulted to the real run
 * @param deps.env variables laid over the reviewer environment key by key (#2498)
 * @param deps.cwd the verified checkout the pane is opened in
 * @param deps.registry the reviewer entries the start is resolved against
 * @param deps.codexConfig reads the codex config, for the start refusal's trust note
 * @param deps.token mints the reviewer's token into the tree before the pane opens
 * @param deps.tmpBase the board's base for the reviewer's private `TMPDIR`
 */
export function spawnReviewer(order: { session: string; cause?: string; causeKey?: string; reviewDepth?: Depth; trust?: ReviewTrust; }, agents: { label: string; status: string; }[], { run = defaultRun, env, cwd, registry, codexConfig, token, tmpBase }: {
        run?: (args: string[]) => string; env?: Record<string, string>; cwd: string; tmpBase?: string;
        registry?: Record<string, ReviewerEntry>; codexConfig?: () => string | null; token?: (tree: string) => string | null;
    }): { label: string; workspace: string; profile: { kind: string; model: string; effort: string; }; } |
{ refusal: string; } {
  const start = reviewerToStart(order, agents, registry);
  if ("refusal" in start) return start;
  const minted = mintForOrder({ trust: order.trust, token, cwd });
  if (minted !== null) return mintedRefusal(start.session, minted);
  return openAndStart({ order, session: start.session, run, env, cwd, tmpBase, codexConfig });
}

type SpawnOutcome = { label: string; workspace: string; profile: { kind: string; model: string; effort: string; }; } | { refusal: string; };

type SpawnOrder = { session: string; cause?: string; causeKey?: string; reviewDepth?: Depth; trust?: ReviewTrust; };

function mintForOrder({ trust, token, cwd }: { trust?: ReviewTrust; token?: (tree: string) => string | null; cwd: string; }): string | null {
  return trust === OUTSIDE || token === undefined ? null : token(cwd);
}

function openAndStart({ order, session, run, env, cwd, tmpBase, codexConfig }: {
  order: SpawnOrder; session: string; run: (args: string[]) => string; env?: Record<string, string>; cwd: string;
  tmpBase?: string; codexConfig?: () => string | null;
}): SpawnOutcome {
  const pane = openPane(run, session, { env: paneEnvironment(session, order.trust, { env, cwd, tmpBase }), cwd: cwd, tmpBase });
  if ("refusal" in pane) return pane;
  return startInPane({ order, run, codexConfig, session, paneId: pane.pane, workspace: pane.workspace });
}

function startInPane({ order, run, codexConfig, session, paneId, workspace }: {
  order: SpawnOrder; run: (args: string[]) => string; codexConfig?: () => string | null;
  session: string; paneId: string; workspace: string;
}): SpawnOutcome {
  const invocation = startInvocation(order, session, paneId);
  if ("refusal" in invocation) return { refusal: `${invocation.refusal}${closedNote(run, workspace)}` };
  const refusal = runInvocation({ run, args: invocation.args, session, codexConfig, workspace });
  if (refusal !== null) return { refusal };
  return { label: session, workspace, profile: invocation.profile };
}

function runInvocation({ run, args, session, codexConfig, workspace }: {
  run: (args: string[]) => string; args: string[]; session: string; codexConfig?: () => string | null; workspace: string;
}): string | null {
  try {
    run(args);
    return null;
  } catch (err) {
    return `${startRefusal(session, err, codexConfig)}${closedNote(run, workspace)}`;
  }
}

export const defaultGit = (cmd: string, args: string[], opts?: object) =>
  execFileSync(cmd, args, { encoding: "utf8", timeout: GIT_TIMEOUT_MS, ...opts, env: sandboxGitEnv() });

/**
 * The paths a review checkout has uncommitted changes in, as `git status --porcelain` names them: the tree's own changes, and each untracked path it holds.
 * It throws when git cannot read the tree, so a caller that removes a tree never removes one it could not inspect.
 * @param path the review checkout to inspect
 * @param git runs a git command, defaulting to the real one
 */
export function uncommittedPathsOf(path: string, git: (cmd: string, args: string[], opts?: object) => string = defaultGit): string[] {
  return uncommittedPathsIn(git("git", ["-C", path, ...UNCOMMITTED_STATUS]));
}

export const defaultRun = (args: string[]) => herdrRun(args);
