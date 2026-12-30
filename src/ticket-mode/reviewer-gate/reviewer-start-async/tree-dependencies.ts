// @ts-check
/** The dependencies of a review tree: the root's linked or installed, then the `ui/` package's tooling. */

import type { LinkResult } from "../index.types.ts";
import { giveRootPackages, ownStoreArguments } from "../review-tree/own-packages.ts";
import { clearedBeforeInstall, installArguments, installFailed, installFinished, uiStepFailed,uiSteps } from "../review-tree/review-install.ts";
import type { TreeInstallAsync,TreeInstallFacts } from "../review-tree/review-install.types.ts";
import { linkReviewDependencies,REAL_LINK_FS, unlinkModules } from "../review-tree/review-links.ts";
import { linkCloneEntries } from "../review-tree/review-links/clone-entries.ts";
import { keyedPlan,reviewDependencyStep } from "../review-tree/review-links/dependency-step.ts";
import { withOwnSources } from "../review-tree/review-links/own-sources.ts";
import { defaultInstallAsync } from "./real-programs.ts";
import type { KeyedDependenciesRequest, KeyedInstallFailure, LinkNote,ReviewTreeLinkRequest, TreeLinking, UiToolingRequest } from "./tree-dependencies.types.ts";

/**
 * THE DEPENDENCY STEP OF A REVIEW TREE at `path`, fed from the clone at `repoRoot`: the step the tree's shape picks
 * ({@link reviewDependencyStep}), then the `ui/` package's tooling (A11-459), whichever step it was. `fs` does the linking and `install` every
 * install. A `ui/` step that fails starts the tree with a note. The re-point of a tree before a direct prompt (`prompt-session/reviewer-repoint/tree-dependencies.ts`) stays off the `ui/` steps,
 * since the sender of the prompt waits for it.
 */
export async function linkReviewTreeAsync({ path, repoRoot, fs = REAL_LINK_FS, install = defaultInstallAsync }: ReviewTreeLinkRequest): Promise<LinkResult | null> {
  const linked = await linkRootAsync({ path, repoRoot, fs, install });
  return typeof linked === "string" ? linked : await withUiTooling({ path, fs, install }, linked);
}

/** The root's packages of the tree at `path`: its own, installed with `install`, when the clone at `repoRoot` does not have the ones it pins (`own-packages.ts`, HEY-275), else links into the clone over `fs`. */
async function linkRootAsync({ path, repoRoot, fs, install }: TreeLinking): Promise<LinkResult | null> {
  unlinkModules(fs, path);
  return await giveRootPackages({ path, repoRoot, install, linkFromClone: () => linkFromCloneAsync({ path, repoRoot, fs, install }) });
}

/** Links the tree at `path` from the clone at `repoRoot` over `fs`, by the step its shape picks ({@link reviewDependencyStep}), then gives it its own sources ({@link withOwnSources}); `install` supplies what a keyed clone lacks. */
async function linkFromCloneAsync({ path, repoRoot, fs, install }: TreeLinking): Promise<LinkResult | null> {
  const where = { path, repoRoot };
  const linked = reviewDependencyStep(fs, where) === "hybrid"
    ? linkReviewDependencies({ path, repoRoot, fs })
    : await linkKeyedDependenciesAsync({ path, repoRoot, fs, install });
  return withOwnSources(fs, where, linked);
}

/**
 * A tree on the KEYED step ({@link reviewDependencyStep} says which) takes its dependencies from the repository's own clone, and the tree's own
 * `package.json` says which. A keyed repository declares its own (`a11ign/agent-org`'s `devDependencies` are the three CI installs), so this is not {@link linkReviewDependencies}'s
 * hybrid link of `packages/*`: a clone that HAS every declared package is linked the plain way -- every entry, nothing of this tree's own
 * replaced -- and a declared package the clone lacks is installed into the TREE ({@link installMissingAsync}), or REFUSED naming it and the command
 * that supplies it (#3110: a reviewer whose tests run under `node --import tsx` died on `ERR_MODULE_NOT_FOUND` because a clone with no
 * `node_modules` read as "nothing to link, nothing wrong"; #3386: a clone's one install goes stale on the next dependency change, and each
 * such change cost a reviewer until a person repaired it). The tree's manifest and not the clone's, because the tree is the pull request's head:
 * a pull request that adds a dependency is the one a clone from before it cannot review. A repository that declares nothing needs no `node_modules`.
 * THE CLONE IS NEVER WRITTEN: the objection to the board fetching from a registry was to a clone every reviewer shares, and the tree is not one.
 *
 * @param request the review tree and the clone it takes packages from
 * @param request.path the review tree whose packages are linked or installed
 * @param request.repoRoot the clone the packages are taken from
 * @param request.fs the file system the links are made over
 * @param request.install installs the packages the clone does not have; the async install by default
 */
export async function linkKeyedDependenciesAsync({ path, repoRoot, fs, install = defaultInstallAsync }: KeyedDependenciesRequest): Promise<LinkResult | null> {
  const plan = keyedPlan(fs, path, repoRoot);
  if ("answer" in plan) return plan.answer;
  if (plan.missing.length === 0) return linkCloneEntries({ fs, path, modules: plan.modules });
  return installMissingAsync({ fs, path, repoRoot, declared: plan.names, missing: plan.missing }, install);
}

/**
 * SUPPLY WHAT THE CLONE LACKS FROM THE TREE: install the tree's own declared packages into the TREE's `node_modules` and answer `null`, or a
 * refusal naming the first line of why it could not, with the hand remedy `review-install.ts` words. The tree is private to one review and is
 * removed with it (`git worktree remove --force`), so nothing a reviewer shares is written and the clone is left as it was. Not a silent
 * link of a partial tree: after the install every declared package must be at `<tree>/node_modules/<name>`.
 * @param facts the tree, its clone, the packages it declares and those the clone lacks
 * @param install runs the install in the tree
 */
async function installMissingAsync(facts: TreeInstallFacts, install: TreeInstallAsync): Promise<LinkResult | null> {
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
async function withUiTooling({ path, fs, install }: UiToolingRequest, linked: null | LinkNote): Promise<LinkResult | null> {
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
