/**
 * The links that give a review tree its dependencies and its own packages' sources; no program is run here (HEY-91).
 *
 * @module
 */

import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync,symlinkSync } from "node:fs";

import { firstLine } from "../../../agents/herdr-agents.ts";
import type { LinkFs } from "../index.types.ts";
import type { LinkReviewRequest, TreeRootLinks } from "./review-links.types.ts";
import { linkPackageModules } from "./review-links/package-modules.ts";
import { linkThirdParty, removeStaleLinks } from "./review-links/root-modules.ts";
import { linkTreePackage, linkVenv } from "./review-links/tree-own-links.ts";
import { declaredLinks,workspacePackages } from "./review-links/tree-package-manifests.ts";
import { unlinkIfLink } from "./review-links/tree-symlinks.ts";

export { declaredPackages } from "./review-links/tree-package-manifests.ts";
export { PNPM_STORE, unlinkIfLink } from "./review-links/tree-symlinks.ts";

export const REAL_LINK_FS: LinkFs = { existsSync, readFileSync, mkdirSync, readdirSync, lstatSync, readlinkSync, symlinkSync, rmSync };

/**
 * Every `node_modules` of the tree at `path` is a directory of its own: a link in its place (a pull request can commit one, and a `.gitignore` of
 * `node_modules/` does not stop it) is removed, over `fs`, before a step writes under it and so into whatever the link names.
 */
export function unlinkModules(fs: LinkFs, path: string): void {
  for (const modules of moduleDirectories(fs, path)) unlinkIfLink(fs, modules);
}

/** Where the tree at `path`, read through `fs`, may have a `node_modules`: its root, its `ui/` and each package of its `packages/`. */
export function moduleDirectories(fs: LinkFs, path: string): string[] {
  return ["", "ui/", ...workspacePackages(fs, path).values().map((directory) => `packages/${directory}/`)].map((directory) => `${path}/${directory}node_modules`);
}

/**
 * GIVE `path`'s tree its dependencies, and answer `null` when it has them or WHY not (#2498). DONE BY THE TICK, NEVER BY THE
 * REVIEWER, for the reason `prepareReviewCheckoutAsync` (`reviewer-start-async/checkout.ts`) is: measured 2026-09-25 under the reviewer's own sandbox, a tree with no
 * `node_modules` makes `npx rstest` reach for the registry, and that writes `~/.npm`, which is read-only there -- so the PR's
 * Acceptance died before its first test (#2376: "0/4; `npx` failed before execution"). With the links below the same `npx` runs.
 *
 * THE HYBRID SHAPE `reviewer.md` teaches, chosen because the other two are worse. Third-party entries (with `.bin` and the store) link to the tick's
 * checkout, so no install runs and no second copy is stored; the tree's own packages link to THIS tree's `packages/`, because a whole-tree link
 * makes every workspace package resolve to the PRIMARY's source and `assert-glob-not-empty --run` REFUSES that tree (#2378, #2218). Other
 * dot-entries are skipped, and `.cache` is the one that matters: it is where `reviewerEnvironment` (`reviewer-environment.ts`) points npm, and a link
 * there would send the instance's cache writes to the primary, which its sandbox cannot write. Idempotent, because it runs on every
 * head-changing push: a package the PR adds, removes or renames is linked or unlinked, and one already right is left alone.
 *
 * LINKED BY THE NAME THE MANIFEST DECLARES, NOT THE DIRECTORY (#3201): `@scope/x` lands in `node_modules/@scope/x`, an unscoped `y` directly in
 * `node_modules/`, and an entry with no readable manifest is skipped ({@link declaredLinks}). The third-party loop leaves the primary's workspace
 * links alone, unscoped and scoped alike: it would otherwise point them at the PRIMARY's `packages/`, the wrong-source tree again.
 *
 * NO SCOPE IS NAMED HERE (HEY-10): every scope directory is the tree's own, linked child by child, so whichever scope the workspace uses, a
 * write under it never lands in the primary.
 *
 * AND EACH PACKAGE'S OWN `node_modules` (#3558, {@link linkPackageModules}): the root links alone left `tsc -p packages/cli` in a review tree at TS2307.
 *
 * `path` is the tree, `repoRoot` the clone it is a checkout beside, and `fs` the filesystem the links are made through (the real one by default).
 */
export function linkReviewDependencies({ path, repoRoot, fs = REAL_LINK_FS }: LinkReviewRequest): string | null {
  const primary = `${repoRoot}/node_modules`;
  if (!fs.existsSync(primary)) return `${primary} does not exist: the tick's own checkout has no dependencies to link`;
  const modules = `${path}/node_modules`;
  return linkTreeOrRefusal(fs, { path, repoRoot, modules });
}

function linkTreeOrRefusal(fs: LinkFs, { path, repoRoot, modules }: TreeRootLinks): string | null {
  try {
    linkTreeRoot(fs, { path, repoRoot, modules });
    return null;
  } catch (error) {
    return `could not link dependencies into ${modules}: ${firstLine(error)}`;
  }
}

/**
 * Links the tree's root `node_modules`, then its packages' own. The tree's own packages are linked after the registry's, so a package the PR moved into the
 * workspace is the tree's own source, not the store's.
 *
 * @param fs the filesystem the links are made through
 * @param tree the tree and the clone it is a checkout beside
 * @param tree.path the tree's path
 * @param tree.repoRoot the clone the tree is a checkout beside
 * @param tree.modules the tree's `node_modules`
 */
function linkTreeRoot(fs: LinkFs, tree: TreeRootLinks): void {
  const { path, repoRoot, modules } = tree;
  const where = { primary: `${repoRoot}/node_modules`, modules, packagesDirs: [`${repoRoot}/packages`, `${path}/packages`] };
  fs.mkdirSync(modules, { recursive: true });
  const registry = linkThirdParty(fs, where);
  const wanted = declaredLinks(fs, path);
  for (const [name, directory] of wanted) linkTreePackage(fs, { target: `${path}/packages/${directory}`, modules, name });
  removeStaleLinks(fs, where, { wanted, kept: registry });
  linkPackageModules(fs, { path, repoRoot, packagesDirs: where.packagesDirs });
  linkVenv(fs, { path, repoRoot });
}
