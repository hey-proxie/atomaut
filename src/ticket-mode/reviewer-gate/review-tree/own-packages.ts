/**
 * A review tree with PACKAGES OF ITS OWN (HEY-275): when its lockfile is not what the clone has installed, links into the clone would review the pull request on somebody else's packages. The board installs the lockfile into the tree instead.
 *
 * pnpm hard-links from its store, so the store is inside the tree too: no file of the tree shares an inode with the host's store or with the clone, and removing the tree removes it all.
 *
 * @module
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { rm } from "node:fs/promises";
import { dirname, join, sep } from "node:path";

import { firstLine, herdrReason } from "../../../agents/herdr-agents.ts";
import type { LinkResult, TreeAndClone } from "../index.types.ts";
import type { InstallFailure, PackageSteps } from "./own-packages.types.ts";
import { installArguments, startWithoutThem, unpublishedDeclared } from "./review-install.ts";
import { declaredPackages, moduleDirectories, REAL_LINK_FS, unlinkIfLink } from "./review-links.ts";
import { linkCloneVenv, withOwnSources } from "./review-links/own-sources.ts";

const LOCKFILE = "pnpm-lock.yaml";
const UI_LOCKFILE = `ui/${LOCKFILE}`;

/** What pnpm records of the install a `node_modules` really holds: the lockfile it was made from. */
const INSTALLED_LOCKFILE = "node_modules/.pnpm/lock.yaml";

/** Where the reviewer's own caches and the board's token live in the `node_modules` of a tree: never cleared with the packages. */
const CACHE_ENTRY = ".cache";

const cacheOf = (tree: string): string => `${tree}/node_modules/${CACHE_ENTRY}`;

/** The store of a `tree` with its own packages; that it is there is what says the tree has them. */
const ownStoreOf = (tree: string): string => `${cacheOf(tree)}/pnpm-store`;

/** Where pnpm 12 keeps the lock of the store of `tree`, which no store setting moves. */
const ownRuntimeDirectoryOf = (tree: string): string => `${cacheOf(tree)}/run`;

/** Whether the tree at `path` was given packages of its own. */
export const hasOwnPackages = (path: string): boolean => existsSync(ownStoreOf(path));

/** What an install in the tree at `path` is told so that it uses the tree's own store; nothing for a tree that has none. */
export const ownStoreArguments = (path: string): string[] => (hasOwnPackages(path) ? ["--store-dir", ownStoreOf(path)] : []);

/**
 * What a reviewer's environment adds in the tree at `path`, so that a `pnpm install` of the acceptance writes inside the checkout, which is all its sandbox may write: the store, in the spellings pnpm 10 and pnpm 12 read, and the
 * directory pnpm 12 locks it in. Nothing for a tree that is linked to the clone.
 */
export function ownPackagesEnvironment(path: string): Record<string, string> {
  if (!hasOwnPackages(path)) return {};
  return { npm_config_store_dir: ownStoreOf(path), pnpm_config_store_dir: ownStoreOf(path), XDG_RUNTIME_DIR: ownRuntimeDirectoryOf(path) };
}
/** The packages of the root of a tree, by `steps`: its own when it needs them ({@link isOwnPackagesNeeded}), else links to the clone. A file that cannot be read or removed on the way is a refusal. */
export async function giveRootPackages(steps: PackageSteps): Promise<LinkResult | null> {
  try {
    return await ownPackagesOrLinks(steps);
  } catch (error) {
    return `could not make ${steps.path}/node_modules ready: ${firstLine(error)}`;
  }
}

async function ownPackagesOrLinks(steps: PackageSteps): Promise<LinkResult | null> {
  const { path, linkFromClone } = steps;
  unlinkCaches(path);
  if (isOwnPackagesNeeded(steps)) return await installOwnPackages(steps);
  if (hasOwnPackages(path)) await removeOwnPackages(path);
  return await linkFromClone();
}

/** Removes a cache of the tree at `path` that is a link: a pull request can commit one that leads into the clone, and the board's install, which no sandbox holds, would write its store through it. */
function unlinkCaches(path: string): void {
  for (const directory of [cacheOf(path), ownStoreOf(path), ownRuntimeDirectoryOf(path)]) unlinkIfLink(REAL_LINK_FS, directory);
}

/**
 * Whether the tree at `path` needs packages of its own and not links into the clone at `repoRoot`: its lockfile is not the one the clone's packages were installed from, its `ui/` lockfile is not the clone's, or an earlier head was given
 * its own (a tree does not go back to links while its installs work). A tree with no lockfile pins nothing, so it is linked.
 */
export function isOwnPackagesNeeded({ path, repoRoot }: TreeAndClone): boolean {
  const pinned = contentOf(`${path}/${LOCKFILE}`);
  if (pinned === null) return false;
  return hasOwnPackages(path) || pinned !== contentOf(`${repoRoot}/${INSTALLED_LOCKFILE}`) || doesChangeUiLockfile({ path, repoRoot });
}

/** The text of `file`, or `null` when there is none. */
const contentOf = (file: string): string | null => (existsSync(file) ? readFileSync(file, "utf8") : null);

function doesChangeUiLockfile({ path, repoRoot }: TreeAndClone): boolean {
  const pinned = contentOf(`${path}/${UI_LOCKFILE}`);
  return pinned !== null && pinned !== contentOf(`${repoRoot}/${UI_LOCKFILE}`);
}

/** Gives the tree of `steps` its own packages, and a workspace the clone's `.venv`. Every earlier package or link goes first: an install over a link would write into the clone. */
async function installOwnPackages(steps: PackageSteps): Promise<LinkResult | null> {
  const { path, repoRoot, install } = steps;
  await clearPackages(path);
  for (const directory of [ownStoreOf(path), ownRuntimeDirectoryOf(path)]) mkdirSync(directory, { recursive: true, mode: 0o700 });
  const arguments_ = [...installArguments(REAL_LINK_FS, path), ...ownStoreArguments(path)];
  const failed = await installFailure(install, path, arguments_);
  if (failed !== null) return await startAfterFailedInstall(steps, failed.failure);
  linkCloneVenv(REAL_LINK_FS, { path, repoRoot });
  return null;
}

/**
 * Runs the own install of the tree at `path` with `arguments_`, and answers the failure it ended with, or null when it succeeded.
 * @param install the install to run
 * @param path the tree
 * @param arguments_ the arguments of the install
 */
async function installFailure(install: PackageSteps["install"], path: string, arguments_: string[]): Promise<InstallFailure | null> {
  try {
    await install({ cwd: path, args: arguments_ });
    return null;
  } catch (error: unknown) {
    return { failure: error };
  }
}

/**
 * What the tree of `steps` starts on when its own install failed with `failure`: the clone's packages, when the clone's checkout has the same lockfiles or no install can supply a package, once all the install left is removed. Any other
 * lockfile is refused, so a pull request is never reviewed on packages it does not pin; its store is kept, and the next try downloads only what is missing.
 */
async function startAfterFailedInstall(steps: PackageSteps, failure: unknown): Promise<LinkResult | null> {
  const { path, repoRoot, linkFromClone } = steps;
  const where = { path, repoRoot };
  if (isPinnedAsTheCloneDoes(where)) {
    await removeOwnPackages(path);
    return withCloneBehindNote(path, await linkFromClone(), failure);
  }
  const unpublished = unpublishedDeclared(failure, declaredNames(path));
  if (unpublished === null) return `\`pnpm install\` of the pull request's own ${LOCKFILE} failed in ${path} (${herdrReason(failure)}), and it is not reviewed on the packages of ${repoRoot}, which are not the ones it pins`;
  await removeOwnPackages(path);
  return withOwnSources(REAL_LINK_FS, where, startWithoutThem({ fs: REAL_LINK_FS, ...where, unpublished }));
}

/** Whether the lockfiles of the tree at `path` are those of the clone's checkout at `repoRoot`, so that only the clone's install is behind. */
const isPinnedAsTheCloneDoes = ({ path, repoRoot }: TreeAndClone): boolean =>
  [LOCKFILE, UI_LOCKFILE].every((file) => contentOf(`${path}/${file}`) === contentOf(`${repoRoot}/${file}`));

/** The packages the root manifest of the tree at `path` declares, and none for a manifest that cannot be read. */
function declaredNames(path: string): string[] {
  const declared = declaredPackages(REAL_LINK_FS, path);
  return "packages" in declared ? Object.keys(declared.packages) : [];
}

/** The answer `linked` of the tree at `path`, saying, before any note of its own, that the clone's packages may not be the pinned ones, whose install failed with `failure`. Unchanged when it was refused or the packages are the pinned ones after all. */
function withCloneBehindNote(path: string, linked: LinkResult | null, failure: unknown): LinkResult | null {
  if (typeof linked === "string" || contentOf(`${path}/${INSTALLED_LOCKFILE}`) === contentOf(`${path}/${LOCKFILE}`)) return linked;
  const note = `The packages in this checkout may not be the ones \`${LOCKFILE}\` pins: the host's clone, which they are linked from, was installed from another lockfile, and an install of this one failed (${herdrReason(failure)}). `
    + "Do not try to install. SAY SO in the verdict, and where a command fails for a package's version, judge it from the pull request's checks (`gh pr checks`).";
  return { note: linked === null ? note : `${note} ${linked.note}` };
}

/** Leaves the tree at `path` as one that never had packages of its own. */
async function removeOwnPackages(path: string): Promise<void> {
  await clearPackages(path);
  await Promise.all([ownStoreOf(path), ownRuntimeDirectoryOf(path)].map(removed));
}

/**
 * Removes every package and every link from the tree at `path`: each `node_modules` of its workspace whole, and of the root's everything but the cache. Off the board's thread, since an installed `node_modules` is tens of thousands of
 * files.
 */
async function clearPackages(path: string): Promise<void> {
  const root = join(path, "node_modules");
  const workspace = [...moduleDirectories(REAL_LINK_FS, path), ...importers(path).map((directory) => `${path}/${directory}/node_modules`)].map((modules) => join(modules));
  const inPackages = workspace.filter((modules) => modules !== root && isInTree(path, dirname(modules)));
  const inRoot = existsSync(root) ? readdirSync(root).filter((entry) => entry !== CACHE_ENTRY).map((entry) => join(root, entry)) : [];
  await Promise.all([...new Set([...inPackages, ...inRoot])].map(removed));
}

/** Removes `entry` and what is under it; a link is removed and never followed. */
const removed = (entry: string): Promise<void> => rm(entry, { recursive: true, force: true });

/**
 * The directories, relative to the tree at `path`, of the packages its lockfile installs for: the keys of its `importers`. Read as text, because a parse of a lockfile of a megabyte would hold the board's thread. pnpm writes each key on
 * a line of its own, two spaces in.
 */
function importers(path: string): string[] {
  const sections = (contentOf(`${path}/${LOCKFILE}`) ?? "").split(/^(?=\S)/m).filter((section) => section.startsWith("importers:"));
  return sections.flatMap((section) => section.matchAll(/^ {2}(\S.*?):(?: \{\})?$/gm).map(([, key]) => key.replace(/^'(.*)'$/, "$1")).toArray());
}

/**
 * Whether `dir` is in the tree at `path` once every link on the way is followed: a package directory committed as a link may lead into the clone.
 * @param path the tree's root, whose links are followed
 * @param directory the directory asked about
 */
const isInTree = (path: string, directory: string): boolean => existsSync(directory) && `${realpathSync(directory)}${sep}`.startsWith(`${realpathSync(path)}${sep}`);
