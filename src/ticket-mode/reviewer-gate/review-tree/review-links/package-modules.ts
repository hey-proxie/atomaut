/**
 * Each tree package's own `node_modules`, given from the tick's same-named package (#3558).
 *
 * @module
 */

import type { LinkFs } from "../../index.types.ts";
import type { PackageModulesEntry, PackageModulesRequest, PackageModulesWhere, StalePackageEntry,TickPackage, UngivenModules } from "./package-modules.types.ts";
import { declaredLinks, manifestName } from "./tree-package-manifests.ts";
import { ensureRealDirectory, isPointingIntoPackages, relink } from "./tree-symlinks.ts";

/**
 * EVERY package of the tick's checkout that has a `node_modules` gives its same-named package of the tree one, FOUND BY THE NAME THE MANIFEST
 * DECLARES like the root links ({@link declaredLinks}): a package the PR renamed away has no counterpart and gets none, and one the tick's checkout
 * has no `node_modules` for gets none, AND LOSES the one an earlier head gave it (the tree's `node_modules` is derived, only this function writes it).
 * A tick checkout with no `packages/` has nothing to give.
 *
 * Works through `fs`, for the tree at `path` and the clone at `repoRoot`, with the workspace links that lead into `packagesDirs`.
 */
export function linkPackageModules(fs: LinkFs, { path, repoRoot, packagesDirs }: PackageModulesRequest) {
  if (!fs.existsSync(`${repoRoot}/packages`)) return;
  const treePackages = declaredLinks(fs, path);
  const given = new Set<string>();
  for (const directory of fs.readdirSync(`${repoRoot}/packages`)) {
    const treeDirectory = linkTickPackage(fs, { path, repoRoot, packagesDirs, treePackages, dir: directory });
    if (treeDirectory !== undefined) given.add(treeDirectory);
  }
  removeUngivenModules(fs, { path, treePackages, given });
}

function removeUngivenModules(fs: LinkFs, { path, treePackages, given }: UngivenModules): void {
  const ungiven = treePackages.values().filter((treeDirectory) => !given.has(treeDirectory)).toArray();
  for (const directory of ungiven) {
    const left = `${path}/packages/${directory}/node_modules`;
    if (fs.lstatSync(left, { throwIfNoEntry: false }) !== undefined) fs.rmSync(left, { recursive: true, force: true });
  }
}

/**
 * Gives the tree's package the `node_modules` of the tick's same-named package, when both have one: the tree's directory for it, or undefined when it has none to give.
 *
 * @param fs the filesystem the links are made through
 * @param tick the package the tick gives the tree's `node_modules`
 * @param tick.path the tree's path
 * @param tick.repoRoot the clone the tree is a checkout beside
 * @param tick.packagesDirs where a workspace link leads
 * @param tick.treePackages the tree's packages, by name (`name -> directory`)
 * @param tick.dir the tick's package's directory under `packages/`
 */
function linkTickPackage(fs: LinkFs, tick: TickPackage): string | undefined {
  const { path, repoRoot, packagesDirs, treePackages, dir } = tick;
  const from = `${repoRoot}/packages/${dir}/node_modules`;
  const treeDirectory = treePackages.get(manifestName(fs, `${repoRoot}/packages/${dir}/package.json`) ?? "");
  if (treeDirectory === undefined || !fs.existsSync(from)) return undefined;
  linkOnePackageModules(fs, { from, to: `${path}/packages/${treeDirectory}/node_modules`, path, packagesDirs, treePackages });
  return treeDirectory;
}

/**
 * GIVE one tree package the `node_modules` the tick's same-named package has (#3558): pnpm puts a package's own dependencies under
 * `packages/<dir>/node_modules`, not at the root, so a build from inside the package (`tsc -p packages/cli`) found none and died at TS2307.
 * A scope directory is made real and linked child by child, as the root's are, so a workspace child can point at THIS tree. `.bin` and
 * other dot-entries are skipped: a package's `.bin` holds the shims of its own workspace bins, which run the PRIMARY's source, and the root's
 * `.bin` (on the PATH of every package script) already has the third-party ones. What an earlier head linked and this one does not is removed.
 *
 * `fs` makes the links, and `where` says what to link: the package's `node_modules` (`from`) into the tree's (`to`).
 */
function linkOnePackageModules(fs: LinkFs, where: PackageModulesWhere) {
  ensureRealDirectory(fs, where.to);
  const wanted = new Set<string>();
  const entries = fs.readdirSync(where.from).filter((name) => !name.startsWith("."));
  for (const entry of entries) {
    linkModulesEntry({ fs, where, entry, wanted });
  }
  removeStalePackageLinks(fs, where.to, wanted);
}

function linkModulesEntry({ fs, where, entry, wanted }: PackageModulesEntry): void {
  if (!entry.startsWith("@")) {
    if (didLinkPackageEntry(fs, where, entry)) wanted.add(entry);
    return;
  }
  ensureRealDirectory(fs, `${where.to}/${entry}`);
  for (const child of fs.readdirSync(`${where.from}/${entry}`)) {
    if (didLinkPackageEntry(fs, where, `${entry}/${child}`)) wanted.add(`${entry}/${child}`);
  }
}

/**
 * Remove what an earlier head linked into a package's `node_modules` and `wanted` no longer names (#3558): a dependency the pull request dropped
 * from the tick's package, a workspace package it removed or renamed. WITHOUT IT a re-pointed tree resolves a dependency the reviewed head does not declare.
 * A scope nothing wanted is removed whole (`rmSync` removes a link and never follows it, so a scope that is somebody's symlink is unlinked, not emptied);
 * only a scope that is still wanted, and so was made real by {@link ensureRealDirectory}, is swept child by child. Dot-entries are never ours.
 *
 * @param fs the filesystem the links are made through
 * @param to the tree package's `node_modules`
 * @param wanted the names that stay
 */
function removeStalePackageLinks(fs: LinkFs, to: string, wanted: Set<string>) {
  const entries = fs.readdirSync(to).filter((name) => !name.startsWith("."));
  for (const entry of entries) {
    removeStaleEntry({ fs, to, entry, wanted });
  }
}

function removeStaleEntry({ fs, to, entry, wanted }: StalePackageEntry): void {
  const drop = (name: string) => fs.rmSync(`${to}/${name}`, { recursive: true, force: true });
  if (!entry.startsWith("@")) {
    if (!wanted.has(entry)) drop(entry);
  } else if ([...wanted].some((name) => name.startsWith(`${entry}/`))) {
    const children = fs.readdirSync(`${to}/${entry}`).filter((name) => !wanted.has(`${entry}/${name}`));
    for (const child of children) drop(`${entry}/${child}`);
  } else drop(entry);
}

/**
 * ONE entry of a package's `node_modules`, `name` being `x` or `@scope/x`. Where the tick's entry leads into its `packages/` it is a WORKSPACE
 * dependency, and the tree's own package of that name is linked instead (nothing, when the tree has none: the PR removed it); anything else,
 * a registry package of the workspace's own scope included, is the store's and is linked to the tick's entry. {@link isPointingIntoPackages} is the same test the root uses.
 * Answers whether it linked, so the caller knows what to keep ({@link removeStalePackageLinks}).
 *
 * `fs` makes the link. `from` and `to` are the package's `node_modules` in the tick's checkout and in the tree, `path` is the tree, `packagesDirs` is where a workspace link leads, and `treePackages` its packages by name.
 */
function didLinkPackageEntry(fs: LinkFs, { from, to, path, packagesDirs, treePackages }: PackageModulesWhere, name: string): boolean {
  if (!isPointingIntoPackages(fs, `${from}/${name}`, packagesDirs)) {
    relink(fs, `${from}/${name}`, `${to}/${name}`);
    return true;
  }
  const directory = treePackages.get(name);
  if (directory !== undefined) relink(fs, `${path}/packages/${directory}`, `${to}/${name}`);
  return directory !== undefined;
}
