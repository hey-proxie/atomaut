/** The dependencies of a tree that is re-pointed: linked from its repository's clone, or installed into the tree when the clone lacks some. */
import { execFileSync } from "node:child_process";

import { pnpmCliInvocation } from "../../lib/npm-cli-executable.ts";
import type { LinkResult, TreeAndClone } from "../../ticket-mode/reviewer-gate/index.types.ts";
import { clearedBeforeInstall, installArguments, installFailed, installFinished } from "../../ticket-mode/reviewer-gate/review-tree/review-install.ts";
import type { TreeInstall, TreeInstallFacts } from "../../ticket-mode/reviewer-gate/review-tree/review-install.types.ts";
import { linkReviewDependencies, REAL_LINK_FS, unlinkModules } from "../../ticket-mode/reviewer-gate/review-tree/review-links.ts";
import { linkCloneEntries } from "../../ticket-mode/reviewer-gate/review-tree/review-links/clone-entries.ts";
import { keyedPlan, reviewDependencyStep } from "../../ticket-mode/reviewer-gate/review-tree/review-links/dependency-step.ts";
import { withOwnSources } from "../../ticket-mode/reviewer-gate/review-tree/review-links/own-sources.ts";
import { TREE_INSTALL_TIMEOUT_MS } from "../../ticket-mode/reviewer-gate/reviewer-start-steps.ts";
import type { InstallIntoTreeInputs, KeyedLinkInputs, TreeInstallOutcome } from "./tree-dependencies.types.ts";

/** The one real install: `pnpm` with `args` in `cwd`, which throws on a non-zero exit with the child's stderr on the error. */
const defaultInstall: TreeInstall = ({ cwd, args }) => {
  const pnpm = pnpmCliInvocation(args);
  execFileSync(pnpm.command, pnpm.args, { cwd, encoding: "utf8", stdio: "pipe", timeout: TREE_INSTALL_TIMEOUT_MS });
};

/**
 * The dependency step of a re-pointed tree: the one {@link reviewDependencyStep} picks for `where`, then {@link withOwnSources}. The board's step also gives a tree its own packages and its `ui/` tooling; this one stays off
 * them, since the sender of the order waits for it.
 */
export function linkShapedDependencies(where: TreeAndClone): LinkResult | null {
  unlinkModules(REAL_LINK_FS, where.path);
  const link = reviewDependencyStep(REAL_LINK_FS, where) === "hybrid" ? linkReviewDependencies : linkKeyedDependencies;
  return withOwnSources(REAL_LINK_FS, where, link(where));
}

/**
 * Links a keyed tree's declared packages from its clone, or installs them into the tree when the clone lacks one: what `linkKeyedDependenciesAsync` does for the board, whose comment says why.
 * @param options the tree, its repository, and the file system and install step, which default to the real ones
 * @param options.path the tree the dependencies are linked into
 * @param options.repoRoot the repository whose clone supplies them
 * @param options.fs the file system the links are made with
 * @param options.install installs the tree's own packages, when the clone lacks some
 */
export function linkKeyedDependencies({ path, repoRoot, fs = REAL_LINK_FS, install = defaultInstall }: KeyedLinkInputs): LinkResult | null {
  const plan = keyedPlan(fs, path, repoRoot);
  if ("answer" in plan) return plan.answer;
  if (plan.missing.length > 0) return installIntoTree({ fs, path, repoRoot, declared: plan.names, missing: plan.missing, install });
  return linkCloneEntries({ fs, path, modules: plan.modules });
}

/**
 * Installs the tree's own declared packages into the TREE's `node_modules`, never into the clone, and answers `null`, or a refusal with the hand remedy when a declared package is still not there.
 * @param options the tree, its repository, the packages it declares and lacks, and the file system and install step
 * @param options.fs the file system the install is checked with
 * @param options.path the tree the packages are installed into
 * @param options.repoRoot the repository the tree is a worktree of
 * @param options.declared the packages the tree declares
 * @param options.missing the declared packages the clone lacks
 * @param options.install runs the install in the tree
 */
function installIntoTree({ fs, path, repoRoot, declared, missing, install }: InstallIntoTreeInputs): LinkResult | null {
  const facts = { fs, path, repoRoot, declared, missing };
  const cleared = clearedBeforeInstall(fs, path);
  if (cleared !== null) return cleared;
  const outcome = runTreeInstall(facts, install);
  if (outcome.failed) return installFailed(facts, outcome.error);
  return installFinished(facts);
}

function runTreeInstall(facts: TreeInstallFacts, install: TreeInstall): TreeInstallOutcome {
  try {
    install({ cwd: facts.path, args: installArguments(facts.fs, facts.path) });
    return { failed: false };
  } catch (error) {
    return { failed: true, error };
  }
}
