/**
 * Which dependency step a review tree takes, by the repository's shape: the hybrid link, or the keyed step.
 *
 * @module
 */

import type { LinkFs, TreeAndClone } from "../index.types.ts";
import type { DependencyStep, KeyedPlan } from "./dependency-step.types.ts";
import { declaredPackages,workspacePackages } from "./tree-package-manifests.ts";

/**
 * THE STEP FOLLOWS THE REPOSITORY'S SHAPE, NOT WHETHER ITS KEY IS EMPTY (HEY-10): the tree at `path` and the clone at `repoRoot`, read through `fs`.
 * Only a `packages/` that holds a named package is a workspace to hybrid-link. And the hybrid link installs nothing, so a tree whose manifest is
 * unreadable or declares a package the clone lacks takes the keyed step, which refuses the first and installs the second into the tree. A clone
 * with no `node_modules` can still give a workspace that depends on nothing; one whose packages declare dependencies stays `hybrid`, which
 * refuses it (#2498), because the keyed step would start the tree without them.
 */
export function reviewDependencyStep(fs: LinkFs, { path, repoRoot }: TreeAndClone): DependencyStep {
  const packages = workspacePackages(fs, path);
  if (packages.size === 0) return "keyed";
  const plan = keyedPlan(fs, path, repoRoot);
  if ("answer" in plan || plan.missing.length > 0) return "keyed";
  return fs.existsSync(plan.modules) || hasDeclaredDependencies(fs, path, packages.values().toArray()) ? "hybrid" : "keyed";
}

/**
 * Whether any of the packages in `directories` under the tree at `path`, read through `fs`, declares a dependency.
 * @param fs the filesystem the manifests are read through
 * @param path the tree's path
 * @param directories the package directories under the tree's `packages/`
 */
function hasDeclaredDependencies(fs: LinkFs, path: string, directories: string[]): boolean {
  return directories.some((directory) => {
    const declared = declaredPackages(fs, `${path}/packages/${directory}`);
    return "packages" in declared && Object.keys(declared.packages).length > 0;
  });
}

/**
 * What `linkKeyedDependencies` (`reviewer-gate-sync.ts`) does before it installs or links: the answer when the manifest cannot be read, else the names the tree declares and those the clone lacks.
 *
 * @param fs the filesystem the manifests are read through
 * @param path the tree's path
 * @param repositoryRoot the clone the tree is a checkout beside
 */
export function keyedPlan(fs: LinkFs, path: string, repositoryRoot: string): KeyedPlan {
  const modules = `${repositoryRoot}/node_modules`;
  const declared = declaredPackages(fs, path);
  if ("unreadable" in declared) return { answer: declared.unreadable };
  const names = Object.keys(declared.packages);
  return { names, missing: names.filter((name) => !fs.existsSync(`${modules}/${name}`)), modules };
}
