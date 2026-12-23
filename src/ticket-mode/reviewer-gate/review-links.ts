/**
 * The links that give a review tree its dependencies and its own packages' sources; no program is run here (HEY-91).
 *
 * @module
 */

import { existsSync, readFileSync, mkdirSync, readdirSync, lstatSync, readlinkSync, symlinkSync, rmSync } from "node:fs";
import { join, relative, dirname, resolve } from "node:path";
import { firstLine } from "../../herdr-agents.ts";

/** pnpm's store, `.bin`'s own referent: its shims compute `basedir` from `$0` without following the symlink, so a linked `.bin` without it points at nothing (#3728). */
export const PNPM_STORE = ".pnpm";

/**
 * What a dependency step answers: `null` (linked), a refusal string, or `{ note }` (#4321) -- the tree STARTS, and the note is put in the reviewer's order because what is in its `node_modules` is partial (a declared package no registry holds).
 */
export type LinkResult = string | null | {note: string};

/**
 * The filesystem calls {@link linkReviewDependencies} makes, so a test can hand it a fake; the default is the real one.
 */
export type LinkFs = Pick<typeof import("node:fs"), "existsSync" | "readFileSync" | "mkdirSync" | "readdirSync" | "lstatSync" | "readlinkSync" | "symlinkSync" | "rmSync">;

export const REAL_LINK_FS: LinkFs = { existsSync, readFileSync, mkdirSync, readdirSync, lstatSync, readlinkSync, symlinkSync, rmSync };

/** How many links {@link pointsIntoPackages} follows: a review tree's link to the primary's link to its `packages/` is two. */
const LINK_HOPS = 4;

/** npm's name rule, scoped or not: what a review tree may link. A name that is a path (`../escape`) is none. */
const LINKABLE_NAME = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/;

/** Which of the two dependency steps a review tree takes: `hybrid` is {@link linkReviewDependencies}, and `keyed` is `linkKeyedDependencies` in `reviewer-gate-sync.ts`. */
export type DependencyStep = "hybrid" | "keyed";

/** A review tree and the clone it takes its dependencies from. */
export type TreeAndClone = { path: string; repoRoot: string; };

/**
 * Every `node_modules` of the tree at `path` is a directory of its own: a link in its place (a pull request can commit one, and a `.gitignore` of
 * `node_modules/` does not stop it) is removed, over `fs`, before a step writes under it and so into whatever the link names.
 */
export function unlinkModules(fs: LinkFs, path: string): void {
  for (const modules of moduleDirectories(fs, path)) unlinkIfLink(fs, modules);
}

/** Where the tree at `path`, read through `fs`, may have a `node_modules`: its root, its `ui/` and each package of its `packages/`. */
export function moduleDirectories(fs: LinkFs, path: string): string[] {
  return ["", "ui/", ...[...workspacePackages(fs, path).values()].map((dir) => `packages/${dir}/`)].map((dir) => `${path}/${dir}node_modules`);
}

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
  return fs.existsSync(plan.modules) || anyDeclaresDependencies(fs, path, [...packages.values()]) ? "hybrid" : "keyed";
}

/** {@link declaredLinks} of the tree or clone at `path`, read through `fs`, and none when it has no `packages/` directory (the trailing slash makes a FILE of that name answer no). */
function workspacePackages(fs: LinkFs, path: string): Map<string, string> {
  return fs.existsSync(`${path}/packages/`) ? declaredLinks(fs, path) : new Map();
}

/** Whether any of the packages in `dirs` under the tree at `path`, read through `fs`, declares a dependency. */
function anyDeclaresDependencies(fs: LinkFs, path: string, dirs: string[]): boolean {
  return dirs.some((dir) => {
    const declared = declaredPackages(fs, `${path}/packages/${dir}`);
    return "packages" in declared && Object.keys(declared.packages).length > 0;
  });
}

/** What `linkKeyedDependencies` (`reviewer-gate-sync.ts`) does before it installs or links: the answer when the manifest cannot be read, else the names the tree declares and those the clone lacks. */
export function keyedPlan(fs: LinkFs, path: string, repoRoot: string): { answer: LinkResult; } | { names: string[]; missing: string[]; modules: string; } {
  const modules = `${repoRoot}/node_modules`;
  const declared = declaredPackages(fs, path);
  if ("unreadable" in declared) return { answer: declared.unreadable };
  const names = Object.keys(declared.packages);
  return { names, missing: names.filter((name) => !fs.existsSync(`${modules}/${name}`)), modules };
}

/**
 * A dependency step's answer `linked`, after the tree has been given ITS OWN sources ({@link linkOwnSources}, over `fs` and `where`) when the step
 * did not refuse. Whichever step ran: the keyed one links the clone's entries whole, and neither links a workspace outside `packages/` to the tree.
 */
export function withOwnSources(fs: LinkFs, where: TreeAndClone, linked: LinkResult): LinkResult {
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
  const declared = [...packages].map(([name, dir]): [string, string] => [name, `${path}/packages/${dir}`]);
  return new Map<string, string | null>([...fromClone, ...declared]);
}

/**
 * Where the tree at `path` holds what the clone at `repoRoot` links as `name` from its directory `source`: `null` when the tree has no such
 * directory, or another package is in it (the pull request removed, moved or renamed it). Read through `fs`.
 */
function treeSource(fs: LinkFs, { path, repoRoot }: TreeAndClone, [name, source]: [string, string]): [string, string | null] {
  const target = join(path, source);
  const packageIn = (dir: string) => manifestName(fs, `${dir}/package.json`);
  return [name, fs.existsSync(target) && packageIn(target) === packageIn(join(repoRoot, source)) ? target : null];
}

/** The entries of the clone's `node_modules` that lead into its own source, as `name -> directory` under `repoRoot`, read through `fs`. */
function cloneSourceLinks(fs: LinkFs, repoRoot: string): [string, string][] {
  const modules = `${repoRoot}/node_modules`;
  if (!fs.existsSync(modules)) return [];
  return installedNames(fs, modules).flatMap((name): [string, string][] => {
    const target = linkTarget(fs, `${modules}/${name}`);
    const source = target === null ? "" : relative(repoRoot, target);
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
function linkOwnSource(fs: LinkFs, { target, modules, name }: { target: string | null; modules: string; name: string; }): void {
  if (target !== null) linkTreePackage(fs, { target, modules, name });
  else if (!isFromOwnStore(fs, modules, name)) unlinkIfLink(fs, ownLinkPath(fs, modules, name));
}

/** Whether `name` under `modules` links into the store of that same `node_modules`, as an install into the tree lays it. Read through `fs`. */
function isFromOwnStore(fs: LinkFs, modules: string, name: string): boolean {
  return linkTarget(fs, `${modules}/${name}`)?.startsWith(`${modules}/${PNPM_STORE}/`) ?? false;
}

/** Where `name` is linked under `modules`, its scope directory made the tree's own first ({@link ownScope}), over `fs`. */
function ownLinkPath(fs: LinkFs, modules: string, name: string): string {
  const link = `${modules}/${name}`;
  if (name.startsWith("@")) ownScope(fs, dirname(link));
  return link;
}

/**
 * The clone's Python environment, for the workspace tree at `path` of a repository that has a Python leg; nothing when the clone at `repoRoot` has none.
 * A `.venv` the tree made for itself is kept. Over `fs`.
 */
function linkVenv(fs: LinkFs, { path, repoRoot }: TreeAndClone): void {
  const own = fs.lstatSync(`${path}/.venv`, { throwIfNoEntry: false });
  if (own !== undefined && !own.isSymbolicLink()) return;
  if (fs.existsSync(`${repoRoot}/.venv`)) relink(fs, `${repoRoot}/.venv`, `${path}/.venv`);
}

/** Link every entry of the clone's `node_modules` into the tree's, but for its dotfiles ({@link PNPM_STORE} and `.bin` excepted); `null` when it has none. */
export function linkCloneEntries({ fs, path, modules }: { fs: LinkFs; path: string; modules: string; }): string | null {
  if (!fs.existsSync(modules)) return null;
  try {
    fs.mkdirSync(`${path}/node_modules`, { recursive: true });
    fs.readdirSync(modules).forEach((entry) => {
      if (isLinkableEntry(entry)) relink(fs, `${modules}/${entry}`, `${path}/node_modules/${entry}`);
    });
    return null;
  } catch (err) {
    return `could not link dependencies into ${path}/node_modules: ${firstLine(err)}`;
  }
}

/** Whether `entry` of a clone's `node_modules` is linked into a tree: every one but the dot-entries, `.bin` and {@link PNPM_STORE} excepted. */
function isLinkableEntry(entry: string): boolean {
  if (entry === ".bin" || entry === PNPM_STORE) return true;
  return !entry.startsWith(".");
}

/**
 * Make `link` a symlink to `target`: nothing when it already is one, a replacement for anything else. Only ever called with a
 * `link` under a review tree's own `node_modules`, so the `rmSync` never reaches the primary (it removes a symlink, not what it names).
 */
function relink(fs: LinkFs, target: string, link: string) {
  const found = fs.lstatSync(link, { throwIfNoEntry: false });
  if (found?.isSymbolicLink() && fs.readlinkSync(link) === target) return;
  if (found !== undefined) fs.rmSync(link, { recursive: true, force: true });
  fs.symlinkSync(target, link);
}

/** Remove `path` when it is a symlink, which never touches what it names. */
export function unlinkIfLink(fs: LinkFs, path: string): void {
  if (fs.lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) fs.rmSync(path, { force: true });
}

/**
 * The packages `path`'s `package.json` declares as `dependencies` or `devDependencies` (not `peerDependencies`, which the installer of
 * a package supplies), by name with the range declared. A tree with NO manifest declares nothing; one whose manifest cannot be read is
 * not "declares nothing" -- that is a refusal, so an unreadable file never passes as a repository that needs no packages.
 */
export function declaredPackages(fs: LinkFs, path: string): { packages: Record<string, string>; } | { unreadable: string; } {
  const file = `${path}/package.json`;
  if (!fs.existsSync(file)) return { packages: {} };
  try {
    const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
    return { packages: { ...manifest.devDependencies, ...manifest.dependencies } };
  } catch (err) {
    return { unreadable: `${file} cannot be read as a manifest (${firstLine(err)})` };
  }
}

/**
 * GIVE `path`'s tree its dependencies, and answer `null` when it has them or WHY not (#2498). DONE BY THE TICK, NEVER BY THE
 * REVIEWER, for the reason `prepareReviewCheckout` (`reviewer-gate-sync.ts`) is: measured 2026-09-25 under the reviewer's own sandbox, a tree with no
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
 */
export function linkReviewDependencies({ path, repoRoot, fs = REAL_LINK_FS }: { path: string; repoRoot: string; fs?: LinkFs; }): string | null {
  const primary = `${repoRoot}/node_modules`;
  const modules = `${path}/node_modules`;
  const where = { primary, modules, packagesDirs: [`${repoRoot}/packages`, `${path}/packages`] };
  if (!fs.existsSync(primary)) return `${primary} does not exist: the tick's own checkout has no dependencies to link`;
  try {
    fs.mkdirSync(modules, { recursive: true });
    const registry = linkThirdParty(fs, where);
    const wanted = declaredLinks(fs, path);
    // After the registry's, so a package the PR moved into the workspace is the tree's own source, not the store's.
    for (const [name, dir] of wanted) linkTreePackage(fs, { target: `${path}/packages/${dir}`, modules, name });
    removeStaleLinks(fs, where, { wanted, kept: registry });
    linkPackageModules(fs, { path, repoRoot, packagesDirs: where.packagesDirs });
    linkVenv(fs, { path, repoRoot });
    return null;
  } catch (err) {
    return `could not link dependencies into ${modules}: ${firstLine(err)}`;
  }
}

/** Link the tree's own package `name` at `target` under `modules`, over `fs`, making its scope directory the tree's own first. */
function linkTreePackage(fs: LinkFs, { target, modules, name }: { target: string; modules: string; name: string; }): void {
  relink(fs, target, ownLinkPath(fs, modules, name));
}

/**
 * Make the directory `scope` of a tree's `node_modules` the tree's own, over `fs`. Where it was a link to a clone's scope, what that held is
 * linked child by child, so nothing is lost and nothing is ever written through it.
 */
function ownScope(fs: LinkFs, scope: string): void {
  const shared = linkTarget(fs, scope);
  ensureRealDir(fs, scope);
  if (shared === null || !fs.existsSync(shared)) return;
  for (const child of fs.readdirSync(shared)) relink(fs, `${shared}/${child}`, `${scope}/${child}`);
}

/**
 * The packages of `path`'s tree as `name -> directory`, where the name is the one `packages/<directory>/package.json` DECLARES (#3201): since the
 * split the directory is not the name (`nvda-worker` is `@a11ign/screenreader-worker`, `cli` is the unscoped `a11ign`). An entry with no manifest, a
 * manifest that does not parse, or one with no linkable name is SKIPPED and not an error: `packages/README.md` is the live case, and a tree that is
 * otherwise right must still be given its dependencies.
 */
function declaredLinks(fs: LinkFs, path: string): Map<string, string> {
  const links = new Map();
  for (const dir of fs.readdirSync(`${path}/packages`)) {
    const name = manifestName(fs, `${path}/packages/${dir}/package.json`);
    if (name !== null && LINKABLE_NAME.test(name)) links.set(name, dir);
  }
  return links;
}

/**
 * The `name` of the manifest at `file`, or `null` for one that is absent (a file where a directory was expected included), unparseable or nameless.
 */
function manifestName(fs: LinkFs, file: string): string | null {
  try {
    const { name } = JSON.parse(fs.readFileSync(file, "utf8"));
    return typeof name === "string" ? name : null;
  } catch {
    return null; // the documented skip, not a swallowed fault: nothing here can say a package is wrong, only that it declares no name to link
  }
}

/**
 * EVERY package of the tick's checkout that has a `node_modules` gives its same-named package of the tree one, FOUND BY THE NAME THE MANIFEST
 * DECLARES like the root links ({@link declaredLinks}): a package the PR renamed away has no counterpart and gets none, and one the tick's checkout
 * has no `node_modules` for gets none, AND LOSES the one an earlier head gave it (the tree's `node_modules` is derived, only this function writes it).
 * A tick checkout with no `packages/` has nothing to give.
 */
function linkPackageModules(fs: LinkFs, { path, repoRoot, packagesDirs }: { path: string; repoRoot: string; packagesDirs: string[]; }) {
  if (!fs.existsSync(`${repoRoot}/packages`)) return;
  const treePackages = declaredLinks(fs, path);
  const given = new Set();
  for (const dir of fs.readdirSync(`${repoRoot}/packages`)) {
    const from = `${repoRoot}/packages/${dir}/node_modules`;
    const treeDir = treePackages.get(manifestName(fs, `${repoRoot}/packages/${dir}/package.json`) ?? "");
    if (treeDir === undefined || !fs.existsSync(from)) continue;
    linkOnePackageModules(fs, { from, to: `${path}/packages/${treeDir}/node_modules`, path, packagesDirs, treePackages });
    given.add(treeDir);
  }
  for (const dir of [...treePackages.values()].filter((treeDir) => !given.has(treeDir))) {
    const left = `${path}/packages/${dir}/node_modules`;
    if (fs.lstatSync(left, { throwIfNoEntry: false }) !== undefined) fs.rmSync(left, { recursive: true, force: true });
  }
}

/**
 * GIVE one tree package the `node_modules` the tick's same-named package has (#3558): pnpm puts a package's own dependencies under
 * `packages/<dir>/node_modules`, not at the root, so a build from inside the package (`tsc -p packages/cli`) found none and died at TS2307.
 * A scope directory is made real and linked child by child, as the root's are, so a workspace child can point at THIS tree. `.bin` and
 * other dot-entries are skipped: a package's `.bin` holds the shims of its own workspace bins, which run the PRIMARY's source, and the root's
 * `.bin` (on the PATH of every package script) already has the third-party ones. What an earlier head linked and this one does not is removed.
 */
function linkOnePackageModules(fs: LinkFs, where: { from: string; to: string; path: string; packagesDirs: string[]; treePackages: Map<string, string>; }) {
  ensureRealDir(fs, where.to);
  const wanted = new Set<string>();
  for (const entry of fs.readdirSync(where.from).filter((name) => !name.startsWith("."))) {
    linkModulesEntry({ fs, where, entry, wanted });
  }
  removeStalePackageLinks(fs, where.to, wanted);
}

function linkModulesEntry({ fs, where, entry, wanted }: { fs: LinkFs; where: { from: string; to: string; path: string; packagesDirs: string[]; treePackages: Map<string, string>; }; entry: string; wanted: Set<string>; }): void {
  if (!entry.startsWith("@")) {
    if (linkPackageEntry(fs, where, entry)) wanted.add(entry);
    return;
  }
  ensureRealDir(fs, `${where.to}/${entry}`);
  for (const child of fs.readdirSync(`${where.from}/${entry}`)) {
    if (linkPackageEntry(fs, where, `${entry}/${child}`)) wanted.add(`${entry}/${child}`);
  }
}

/**
 * Remove what an earlier head linked into a package's `node_modules` and `wanted` no longer names (#3558): a dependency the pull request dropped
 * from the tick's package, a workspace package it removed or renamed. WITHOUT IT a re-pointed tree resolves a dependency the reviewed head does not declare.
 * A scope nothing wanted is removed whole (`rmSync` removes a link and never follows it, so a scope that is somebody's symlink is unlinked, not emptied);
 * only a scope that is still wanted, and so was made real by {@link ensureRealDir}, is swept child by child. Dot-entries are never ours.
 */
function removeStalePackageLinks(fs: LinkFs, to: string, wanted: Set<string>) {
  for (const entry of fs.readdirSync(to).filter((name) => !name.startsWith("."))) {
    removeStaleEntry({ fs, to, entry, wanted });
  }
}

function removeStaleEntry({ fs, to, entry, wanted }: { fs: LinkFs; to: string; entry: string; wanted: Set<string>; }): void {
  const drop = (name: string) => fs.rmSync(`${to}/${name}`, { recursive: true, force: true });
  if (!entry.startsWith("@")) {
    if (!wanted.has(entry)) drop(entry);
    return;
  }
  if ([...wanted].some((name) => name.startsWith(`${entry}/`))) {
    for (const child of fs.readdirSync(`${to}/${entry}`).filter((name) => !wanted.has(`${entry}/${name}`))) drop(`${entry}/${child}`);
    return;
  }
  drop(entry);
}

/**
 * ONE entry of a package's `node_modules`, `name` being `x` or `@scope/x`. Where the tick's entry leads into its `packages/` it is a WORKSPACE
 * dependency, and the tree's own package of that name is linked instead (nothing, when the tree has none: the PR removed it); anything else,
 * a registry package of the workspace's own scope included, is the store's and is linked to the tick's entry. {@link pointsIntoPackages} is the same test the root uses.
 * Answers whether it linked, so the caller knows what to keep ({@link removeStalePackageLinks}).
 */
function linkPackageEntry(fs: LinkFs, { from, to, path, packagesDirs, treePackages }: { from: string; to: string; path: string; packagesDirs: string[]; treePackages: Map<string, string>; }, name: string): boolean {
  if (!pointsIntoPackages(fs, `${from}/${name}`, packagesDirs)) {
    relink(fs, `${from}/${name}`, `${to}/${name}`);
    return true;
  }
  const dir = treePackages.get(name);
  if (dir !== undefined) relink(fs, `${path}/packages/${dir}`, `${to}/${name}`);
  return dir !== undefined;
}

/**
 * Does `link` lead, by symlinks alone, into one of `packagesDirs`: a workspace package rather than a third-party dependency?
 */
function pointsIntoPackages(fs: LinkFs, link: string, packagesDirs: string[]): boolean {
  let at = link;
  for (let hop = 0; hop < LINK_HOPS; hop++) {
    const target = linkTarget(fs, at);
    if (target === null) return false;
    if (packagesDirs.some((dir) => target.startsWith(`${dir}/`))) return true;
    at = target;
  }
  return false;
}

/**
 * Where the symlink `link` points, absolute (`readlink` is relative to the link's own directory, and the primary's workspace links are); `null` when it is not one.
 */
function linkTarget(fs: LinkFs, link: string): string | null {
  const found = fs.lstatSync(link, { throwIfNoEntry: false });
  return found?.isSymbolicLink() ? resolve(dirname(link), fs.readlinkSync(link)) : null;
}

/** A real directory at `dir`, never a link to somebody else's: a write into a symlinked `node_modules` lands in the PRIMARY (#2181). */
function ensureRealDir(fs: LinkFs, dir: string) {
  unlinkIfLink(fs, dir);
  fs.mkdirSync(dir, { recursive: true });
}

/**
 * Remove what an earlier run linked and `wanted` no longer names: a package the PR removed or renamed, and an unscoped workspace link (the primary's
 * or this tree's). `kept` is the scopes' registry entries ({@link linkScope}), which are not workspace packages and so not in `wanted`. A scope that
 * is a real directory is the tree's own, so what neither names is removed from it, and the whole of it when neither names anything under it. `fs`
 * works on `modules`, and `packagesDirs` are where a workspace link leads.
 */
function removeStaleLinks(fs: LinkFs, { modules, packagesDirs }: { modules: string; packagesDirs: string[]; }, { wanted, kept }: { wanted: Map<string, string>; kept: string[]; }) {
  const linked = new Set([...wanted.keys(), ...kept]);
  for (const entry of fs.readdirSync(modules)) {
    if (isOwnScope(fs, modules, entry)) removeStaleScoped(fs, `${modules}/${entry}`, (child) => linked.has(`${entry}/${child}`));
    else if (!wanted.has(entry) && pointsIntoPackages(fs, `${modules}/${entry}`, packagesDirs)) fs.rmSync(`${modules}/${entry}`, { force: true });
  }
}

/** Whether `entry` of `modules`, read through `fs`, is a scope directory of the tree's own and not a link. */
function isOwnScope(fs: LinkFs, modules: string, entry: string): boolean {
  return entry.startsWith("@") && fs.lstatSync(`${modules}/${entry}`).isDirectory();
}

/** {@link removeStaleLinks} for one scope directory `scope` of the tree's own, over `fs`: what `isLinked` does not know goes. */
function removeStaleScoped(fs: LinkFs, scope: string, isLinked: (child: string) => boolean): void {
  const children = fs.readdirSync(scope);
  const stale = children.filter((child) => !isLinked(child));
  if (stale.length === children.length) fs.rmSync(scope, { recursive: true, force: true });
  else for (const child of stale) fs.rmSync(`${scope}/${child}`, { recursive: true, force: true });
}

/**
 * Third-party entries, `.bin` and the store to the tick's checkout (`primary`), except its OWN workspace packages, which lead into `packagesDirs`:
 * those are the tree's to link, by name, under `modules`. A scope is linked child by child ({@link linkScope}); answers the scoped names it linked,
 * so {@link removeStaleLinks} keeps them. Over `fs`.
 */
function linkThirdParty(fs: LinkFs, { primary, modules, packagesDirs }: { primary: string; modules: string; packagesDirs: string[]; }): string[] {
  const scoped: string[] = [];
  for (const entry of fs.readdirSync(primary)) {
    if (entry.startsWith("@")) scoped.push(...linkScope(fs, { primary, modules, packagesDirs }, entry));
    else if (isLinkableEntry(entry) && !pointsIntoPackages(fs, `${primary}/${entry}`, packagesDirs)) relink(fs, `${primary}/${entry}`, `${modules}/${entry}`);
  }
  return scoped;
}

/**
 * The registry's entries of one `scope` of the tick's root (`primary`), linked to the tick's own (#3816): they lead into `.pnpm`, not `packages/`, so
 * they are the store's like any third-party entry and a tree that lacks them dies at ERR_MODULE_NOT_FOUND before its Acceptance runs. An entry that
 * leads into `packagesDirs` is a workspace package and is the tree's to link by declared name ({@link declaredLinks}), so it is skipped here.
 * The scope under `modules` is never left as a link to the tick's: the workspace links under it would read the PRIMARY's source. Over `fs`.
 */
function linkScope(fs: LinkFs, { primary, modules, packagesDirs }: { primary: string; modules: string; packagesDirs: string[]; }, scope: string): string[] {
  unlinkIfLink(fs, `${modules}/${scope}`);
  const registry = fs.readdirSync(`${primary}/${scope}`).filter((child) => !child.startsWith(".") && !pointsIntoPackages(fs, `${primary}/${scope}/${child}`, packagesDirs));
  if (registry.length > 0) ensureRealDir(fs, `${modules}/${scope}`);
  for (const child of registry) relink(fs, `${primary}/${scope}/${child}`, `${modules}/${scope}/${child}`);
  return registry.map((child) => `${scope}/${child}`);
}
