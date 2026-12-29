/** Installing into a review tree the packages its clone lacks. */
import type { LinkResult } from "../../ticket-mode/reviewer-gate/index.types.ts";
import { clearedBeforeInstall, installArguments, installFailed, installFinished } from "../../ticket-mode/reviewer-gate/review-install.ts";
import type { TreeInstall, TreeInstallFacts } from "../../ticket-mode/reviewer-gate/review-install.types.ts";
import type { InstallIntoTreeInputs, TreeInstallOutcome } from "./tree-install.types.ts";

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
export function installIntoTree({ fs, path, repoRoot, declared, missing, install }: InstallIntoTreeInputs): LinkResult {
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
