/**
 * The tree's own sources: every package that is source resolves to the tree's, never the clone's.
 *
 * @module
 */

import { join, relative } from "node:path";

import type { LinkFs, LinkResult,TreeAndClone } from "../../index.types.ts";
import type { OwnSourceLink } from "./own-sources.types.ts";
import { linkTreePackage, linkVenv, ownLinkPath } from "./tree-own-links.ts";
import { manifestName,workspacePackages } from "./tree-package-manifests.ts";
import { linkTarget, PNPM_STORE,unlinkIfLink } from "./tree-symlinks.ts";

/**
 * A dependency step's answer `linked`, after the tree has been given ITS OWN sources ({@link linkOwnSources}, over `fs` and `where`) when the step
 * did not refuse. Whichever step ran: the keyed one links the clone's entries whole, and neither links a workspace outside `packages/` to the tree.
 */
export function withOwnSources(fs: LinkFs, where: TreeAndClone, linked: LinkResult | null): LinkResult | null {
  if (typeof linked !== "string") linkOwnSources(fs, where);
  return linked;
}

/**
 * EVERY PACKAGE THAT IS SOURCE RESOLVES TO THE TREE'S, NEVER THE CLONE'S (#2378, HEY-10): the tree at `path` has each package its `packages/`
 * declares, and each the clone at `repoRoot` links into its own source, under `node_modules/<name>`. A link that reaches the clone's source
 * makes a run in the tree measure the clone's branch. A workspace's clone `.venv` comes with them. `fs` does the reading and linking.
 */
function linkOwnSources(fs: LinkFs, { path, repoRoot }: TreeAndClone): void {
  const packages = workspacePackages(fs, path);
  const sources = ownSources(fs, { path, repoRoot }, packages);
  const modules = `${path}/node_modules`;
  if (sources.size > 0) fs.mkdirSync(modules, { recursive: true });
  for (const [name, target] of sources) linkOwnSource(fs, { target, modules, name });
  if (packages.size > 0) linkVenv(fs, { path, repoRoot });
}

/** Gives the tree at `path` the Python environment of the clone at `repoRoot` when it is a workspace, over `fs`. */
export function linkCloneVenv(fs: LinkFs, { path, repoRoot }: TreeAndClone): void {
  if (workspacePackages(fs, path).size > 0) linkVenv(fs, { path, repoRoot });
}

/**
 * `name -> directory of the tree` (`null`: the tree has none) for every package that is source: what the clone at `repoRoot` links into its own,
 * then the `packages` the tree at `path` declares, which win over the clone's. Read through `fs`.
 */
function ownSources(fs: LinkFs, { path, repoRoot }: TreeAndClone, packages: Map<string, string>): Map<string, string | null> {
  const fromClone = cloneSourceLinks(fs, repoRoot).map((link) => treeSource(fs, { path, repoRoot }, link));
  const declared = [...packages].map(([name, directory]): [string, string] => [name, `${path}/packages/${directory}`]);
  return new Map<string, string | null>([...fromClone, ...declared]);
}

/**
 * Where the tree at `path` holds what the clone at `repoRoot` links as `name` from its directory `source`: `null` when the tree has no such
 * directory, or another package is in it (the pull request removed, moved or renamed it). Read through `fs`.
 */
function treeSource(fs: LinkFs, { path, repoRoot }: TreeAndClone, [name, source]: [string, string]): [string, string | null] {
  const target = join(path, source);
  const packageIn = (directory: string) => manifestName(fs, `${directory}/package.json`);
  return [name, fs.existsSync(target) && packageIn(target) === packageIn(join(repoRoot, source)) ? target : null];
}

/**
 * The entries of the clone's `node_modules` that lead into its own source, as `name -> directory` under `repositoryRoot`, read through `fs`.
 * @param fs the filesystem the links are read through
 * @param repositoryRoot the clone whose `node_modules` is read
 */
function cloneSourceLinks(fs: LinkFs, repositoryRoot: string): [string, string][] {
  const modules = `${repositoryRoot}/node_modules`;
  if (!fs.existsSync(modules)) return [];
  return installedNames(fs, modules).flatMap((name): [string, string][] => {
    const target = linkTarget(fs, `${modules}/${name}`);
    const source = target === null ? "" : relative(repositoryRoot, target);
    return isSourceDirectory(source) ? [[name, source]] : [];
  });
}

/** Whether `source`, relative to a checkout, is a directory of its own code: inside it and in no `node_modules`. */
function isSourceDirectory(source: string): boolean {
  if (source === "" || source.startsWith("..")) return false;
  return !source.split("/").includes("node_modules");
}

/** The package names under the `node_modules` directory `modules`, a scope's children by their full names, read through `fs`. */
function installedNames(fs: LinkFs, modules: string): string[] {
  return fs.readdirSync(modules).flatMap((entry) => (entry.startsWith("@")
    ? fs.readdirSync(`${modules}/${entry}`).map((child) => `${entry}/${child}`)
    : [entry]));
}

/**
 * Link `name` under `modules` to the tree's own `target`; where the tree has none (`null`), a link there is removed, unless an install put it there
 * (the pull request moved the package to the registry). Over `fs`.
 */
function linkOwnSource(fs: LinkFs, { target, modules, name }: OwnSourceLink): void {
  if (target !== null) linkTreePackage(fs, { target, modules, name });
  else if (!isFromOwnStore(fs, modules, name)) unlinkIfLink(fs, ownLinkPath(fs, modules, name));
}

/** Whether `name` under `modules` links into the store of that same `node_modules`, as an install into the tree lays it. Read through `fs`. */
function isFromOwnStore(fs: LinkFs, modules: string, name: string): boolean {
  return linkTarget(fs, `${modules}/${name}`)?.startsWith(`${modules}/${PNPM_STORE}/`) ?? false;
}
