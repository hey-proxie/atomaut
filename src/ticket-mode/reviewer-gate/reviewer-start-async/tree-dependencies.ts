// @ts-check
/** The dependencies of a review tree: the root's linked or installed, then the `ui/` package's tooling. */

import type { LinkResult } from "../index.types.ts";
import { giveRootPackages, ownStoreArguments } from "../own-packages.ts";
import { clearedBeforeInstall, installArguments, installFailed, installFinished, uiStepFailed,uiSteps } from "../review-install.ts";
import type { TreeInstallAsync,TreeInstallFacts } from "../review-install.types.ts";
import { linkReviewDependencies,REAL_LINK_FS, unlinkModules } from "../review-links.ts";
import { linkCloneEntries } from "../review-links/clone-entries.ts";
import { keyedPlan,reviewDependencyStep } from "../review-links/dependency-step.ts";
import { withOwnSources } from "../review-links/own-sources.ts";
import { defaultInstallAsync } from "./real-programs.ts";
import type { KeyedDependenciesRequest, KeyedInstallFailure, LinkNote,ReviewTreeLinkRequest, TreeLinking, UiToolingRequest } from "./tree-dependencies.types.ts";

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

/** {@link import("../../../reviewer/reviewer-gate-sync.ts").linkShapedDependencies} for `path` and `repoRoot` over `fs` and an async `install`. */
async function linkFromCloneAsync({ path, repoRoot, fs, install }: TreeLinking): Promise<LinkResult> {
  const where = { path, repoRoot };
  const linked = reviewDependencyStep(fs, where) === "hybrid"
    ? linkReviewDependencies({ path, repoRoot, fs })
    : await linkKeyedDependenciesAsync({ path, repoRoot, fs, install });
  return withOwnSources(fs, where, linked);
}

/** {@link import("../../../reviewer/reviewer-gate-sync.ts").linkKeyedDependencies} over an async install.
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
