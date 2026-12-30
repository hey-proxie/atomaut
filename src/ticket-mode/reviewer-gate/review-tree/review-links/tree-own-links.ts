/**
 * A link written into the tree's own directories: a package under a scope made the tree's own first, and the clone's Python environment.
 *
 * @module
 */

import { dirname } from "node:path";

import type { LinkFs, TreeAndClone } from "../../index.types.ts";
import type { TreePackageLink } from "./tree-own-links.types.ts";
import { ensureRealDirectory,linkTarget, relink } from "./tree-symlinks.ts";

/**
 * The clone's Python environment, for the workspace tree at `path` of a repository that has a Python leg; nothing when the clone at `repoRoot` has none.
 * A `.venv` the tree made for itself is kept. Over `fs`.
 */
export function linkVenv(fs: LinkFs, { path, repoRoot }: TreeAndClone): void {
  const own = fs.lstatSync(`${path}/.venv`, { throwIfNoEntry: false });
  if (own !== undefined && !own.isSymbolicLink()) return;
  if (fs.existsSync(`${repoRoot}/.venv`)) relink(fs, `${repoRoot}/.venv`, `${path}/.venv`);
}

/** Link the tree's own package `name` at `target` under `modules`, over `fs`, making its scope directory the tree's own first. */
export function linkTreePackage(fs: LinkFs, { target, modules, name }: TreePackageLink): void {
  relink(fs, target, ownLinkPath(fs, modules, name));
}

/** Where `name` is linked under `modules`, its scope directory made the tree's own first ({@link ownScope}), over `fs`. */
export function ownLinkPath(fs: LinkFs, modules: string, name: string): string {
  const link = `${modules}/${name}`;
  if (name.startsWith("@")) ownScope(fs, dirname(link));
  return link;
}

/**
 * Make the directory `scope` of a tree's `node_modules` the tree's own, over `fs`. Where it was a link to a clone's scope, what that held is
 * linked child by child, so nothing is lost and nothing is ever written through it.
 */
function ownScope(fs: LinkFs, scope: string): void {
  const shared = linkTarget(fs, scope);
  ensureRealDirectory(fs, scope);
  if (shared === null || !fs.existsSync(shared)) return;
  for (const child of fs.readdirSync(shared)) relink(fs, `${shared}/${child}`, `${scope}/${child}`);
}
