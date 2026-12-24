/**
 * What a review tree installs when its clone lacks a declared package, what its `ui/` package needs, and what each refusal says; no program is run here (HEY-91).
 *
 * @module
 */

import { type LinkFs, declaredPackages, type LinkResult, linkCloneEntries, PNPM_STORE, unlinkIfLink } from "./review-links.ts";
import { herdrReason, firstLine } from "../../agents/herdr-agents.ts";

/** The shared facts of `installIntoTree` (`reviewer-gate-sync.ts`) and its async form: the tree, the clone it takes packages from, what the tree declares and what the clone lacks. */
export type TreeInstallFacts = { fs: LinkFs; path: string; repoRoot: string; declared: string[]; missing: string[]; };

/**
 * What the clone lacks and how to supply it, the tail of every install refusal.
 * @param given the tree, the clone it takes packages from, and what the clone lacks
 * @param given.fs the file system the tree is read through
 * @param given.path the tree's path
 * @param given.repoRoot the clone's path
 * @param given.missing the declared packages the clone lacks
 */
const lacksText = ({ fs, path, repoRoot, missing }: { fs: LinkFs; path: string; repoRoot: string; missing: string[]; }): string =>
  `${repoRoot}/node_modules lacks ${namedList(missing)}, which ${path}/package.json declares; supply `
  + `${missing.length === 1 ? "it" : "them"} with ${supplyCommand({ fs, path, repoRoot })}`;

/**
 * "`a`", "`a` and `b`", "`a`, `b` and `c`".
 * @param names the package names to list, in order
 */
function namedList(names: string[]): string {
  const quoted = names.map((name) => `\`${name}\``);
  return quoted.length < 2 ? quoted.join("") : `${quoted.slice(0, -1).join(", ")} and ${quoted[quoted.length - 1]}`;
}

/**
 * THE COMMAND THAT SUPPLIES A KEYED CLONE'S MISSING PACKAGES BY HAND, spelled for what the clone has -- the refusal's remedy for when
 * `installIntoTree` (`reviewer-gate-sync.ts`) could not. With a manifest it is `pnpm install` in the clone, which reads the versions it declares and writes no
 * lockfile. WITHOUT ONE -- a repository whose FIRST pull request adds the root `package.json`, and the clone sits on `main` -- that command
 * answers `ERR_PNPM_NO_PKG_MANIFEST` (#3264, found on `screenreader-worker#2`), so the install is made in the TREE, whose manifest exists, and what
 * it makes REPLACES the clone's `node_modules`. NOT `mv` over it: a clone from before a dependency was added already HAS a `node_modules`, and `mv`
 * into an existing directory moves the tree's INSIDE it (`node_modules/node_modules`), leaving every declared package still missing (#3386,
 * found on `screenreader-worker#10`). Not a merge either: `cp -a` onto it refuses an entry that is a directory in one and a link in the other (measured:
 * `cannot overwrite directory`), and two pnpm layouts mixed is what a clone should not hold. A clone's `node_modules` is derived, so one that is
 * replaced by a complete install is repaired, and the command is safe to run twice. `cp -a` rather than `mv`, so the tree being reviewed keeps its own.
 * @param given the tree's path, the clone's path, and the file system the tree is read through
 * @param given.fs the file system the tree is read through
 * @param given.path the tree's path
 * @param given.repoRoot the clone's path
 */
function supplyCommand({ fs, path, repoRoot }: { fs: LinkFs; path: string; repoRoot: string; }): string {
  if (fs.existsSync(`${repoRoot}/package.json`)) {
    return `\`cd ${repoRoot} && pnpm install --no-lockfile\`, which installs every declared dependency and writes no lockfile`;
  }
  return `\`cd ${path} && pnpm ${installArgs(fs, path).join(" ")}\` and then `
    + `\`rm -rf ${repoRoot}/node_modules && cp -a ${path}/node_modules ${repoRoot}/node_modules\` `
    + `(${repoRoot} has no package.json, so \`pnpm install\` there answers ERR_PNPM_NO_PKG_MANIFEST; the tree's is the manifest that exists, `
    + "and the old `node_modules` is removed first because `mv` or `cp` into one that is there nests or refuses)";
}

/**
 * THE INSTALL ARGUMENTS for a tree: `--frozen-lockfile` when the tree has a lockfile (it is the pull request's head, so what it pins is what
 * the author ran), `--no-lockfile` when it has none (`a11ign/agent-org` has none, so a frozen install cannot run there, #113). `--ignore-scripts`
 * because a review tree runs nobody's `postinstall`.
 * @param fs the file system the tree is read through
 * @param path the tree's path
 */
export function installArgs(fs: LinkFs, path: string): string[] {
  return ["install", fs.existsSync(`${path}/pnpm-lock.yaml`) ? "--frozen-lockfile" : "--no-lockfile", "--ignore-scripts"];
}

/**
 * The install `linkKeyedDependencies` (`reviewer-gate-sync.ts`) makes, as a seam so a test can count it, fail it or fake what it writes.
 */
export type TreeInstall = (run: {cwd: string, args: string[]}) => void;

/** A tree's install, answering a promise: it rejects on a non-zero exit with the child's output on the error. */
export type TreeInstallAsync = (run: { cwd: string; args: string[]; }) => Promise<void>;

/** The `ui/` package's browser step: the chromium its UI tests drive, laid in `~/.cache/ms-playwright`, which the reviewer's sandbox cannot write (A11-459). */
const UI_BROWSER_ARGS = ["exec", "playwright-core", "install", "chromium"];

const PLAYWRIGHT_PACKAGES = ["playwright-core", "playwright", "@playwright/test"];

/** One program the tick runs for a tree's `ui/` package: `pnpm <args>` in `cwd`. */
type UiStep = { cwd: string; args: string[]; };

/**
 * THE STEPS THAT MAKE A TREE'S `ui/` PACKAGE RUNNABLE (A11-459): `ui/` is a package of its own, so the root links give it no `node_modules`, and its
 * Acceptance (`pnpm --dir ui exec ...`) died in the reviewer's sandbox, which can neither reach the registry nor write `~/.cache`. Its install, then,
 * for a package that declares Playwright, the browser its tests need, both made by the TICK for the reason `prepareReviewCheckout` (`reviewer-gate-sync.ts`) is. Empty for
 * a tree with no `ui/package.json`. `fs` reads the tree at `path`. Both are idempotent, so they run on every head-changing push: an install that is
 * current and a browser already in `~/.cache/ms-playwright` cost a second. `storeArgs` name the store of a tree with its own packages (`own-packages.ts`).
 */
export function uiSteps(fs: LinkFs, path: string, storeArgs: string[] = []): UiStep[] {
  const cwd = `${path}/ui`;
  if (!fs.existsSync(`${cwd}/package.json`)) return [];
  const install = { cwd, args: [...uiInstallArgs(fs, path), ...storeArgs] };
  return drivesBrowser(fs, cwd) ? [install, { cwd, args: UI_BROWSER_ARGS }] : [install];
}

/**
 * {@link installArgs} for the `ui/` package of the tree at `path`, read through `fs`. A `ui/` with no lockfile inside a pnpm workspace may be a
 * member of it, and pnpm would then install the whole workspace from the root, writing THROUGH the root's links into the clone (HEY-10): it is
 * installed on its own instead.
 */
function uiInstallArgs(fs: LinkFs, path: string): string[] {
  const args = installArgs(fs, `${path}/ui`);
  const mayBeMember = !fs.existsSync(`${path}/ui/pnpm-lock.yaml`) && fs.existsSync(`${path}/pnpm-workspace.yaml`);
  return mayBeMember ? [...args, "--ignore-workspace"] : args;
}

/** Whether the package at `cwd`, read through `fs`, declares a Playwright package: only then does its tooling include a browser. */
function drivesBrowser(fs: LinkFs, cwd: string): boolean {
  const declared = declaredPackages(fs, cwd);
  return "packages" in declared && PLAYWRIGHT_PACKAGES.some((name) => name in declared.packages);
}

/**
 * The answer when a `ui/` step failed: the tree STARTS and the reviewer's order carries a note, as for a package no registry holds ({@link startWithoutThem}). A refusal would leave every pull request of the repository
 * without a reviewer while the registry or the browser CDN is down, a docs-only one included; the reviewer is told the UI tests could not run, so it judges them from the pull request's checks and says so.
 * @param step the `ui/` step that failed: its program and its folder
 * @param err what the step threw
 */
export function uiStepFailed(step: UiStep, err: unknown): { note: string; } {
  return { note: `The \`ui/\` package's tooling was NOT made ready in this checkout: \`pnpm ${step.args.join(" ")}\` in ${step.cwd} failed (${herdrReason(err)}). `
    + "Do not run the UI tests here and do not try to install anything: judge the Acceptance of the UI from the repository's `checks` run on the pull request's head (`gh pr checks`), and SAY SO in the verdict." };
}

/**
 * The answer when `pnpm install` ran: `null` when every declared package is in the tree, else the refusal naming those it finished without.
 * @param given the tree, the clone it takes packages from, what the tree declares and what the clone lacks
 * @param given.fs the file system the tree is read through
 * @param given.path the tree's path
 * @param given.repoRoot the clone's path
 * @param given.declared the packages the tree declares
 * @param given.missing the declared packages the clone lacks
 */
export function installFinished({ fs, path, repoRoot, declared, missing }: TreeInstallFacts): LinkResult {
  const absent = declared.filter((name) => !fs.existsSync(`${path}/node_modules/${name}`));
  return absent.length === 0 ? null : `\`pnpm install\` in ${path} finished without ${namedList(absent)}; ${lacksText({ fs, path, repoRoot, missing })}`;
}

/**
 * The answer when `pnpm install` threw `err`: the tree starts without packages no registry holds, or the install is refused naming the hand remedy.
 * @param given the tree, the clone it takes packages from, what the tree declares and what the clone lacks
 * @param given.fs the file system the tree is read through
 * @param given.path the tree's path
 * @param given.repoRoot the clone's path
 * @param given.declared the packages the tree declares
 * @param given.missing the declared packages the clone lacks
 * @param err what `pnpm install` threw
 */
export function installFailed({ fs, path, repoRoot, declared, missing }: TreeInstallFacts, err: unknown): LinkResult {
  const unpublished = unpublishedDeclared(err, declared);
  if (unpublished !== null) return startWithoutThem({ fs, path, repoRoot, unpublished });
  return `\`pnpm install\` in ${path} failed (${herdrReason(err)}); ${lacksText({ fs, path, repoRoot, missing })}`;
}

/**
 * THE DECLARED PACKAGES A FAILED INSTALL FAILED ONLY BECAUSE THE REGISTRY DOES NOT HOLD (#4321), or `null` when it failed for anything else.
 * `a11ign/lab` declares `@a11ign/control`, which no registry publishes (its `ci.yml` lays the repository over a checkout of the core), so the
 * install there can never succeed and its pull request's reviewer was `UNDELIVERED` for 30 ticks. pnpm prints the verdict on STDOUT (measured
 * 2026-10-09: `ERR_PNPM_FETCH_404  GET https://registry.npmjs.org/@a11ign%2Fcontrol: Not Found - 404`, stderr empty), so all of the error's text is read.
 *
 * NARROW ON PURPOSE: every `ERR_PNPM_*` code printed must be `ERR_PNPM_FETCH_404` and at least one DECLARED name must be the one it names. A
 * network failure, a lockfile mismatch, a version the registry does not hold (`ERR_PNPM_NO_MATCHING_VERSION`) or a 404 for a name the tree does
 * not declare is still a refusal, because the tree would not be reviewable for a reason `checks` cannot make up for.
 * @param err what the install threw
 * @param declared the packages the tree declares
 */
export function unpublishedDeclared(err: unknown, declared: string[]): string[] | null {
  const failure = (err as any);
  const text = [failure?.stdout, failure?.stderr, failure?.message].map((part) => (part === undefined || part === null ? "" : String(part))).join("\n");
  const codes = text.match(/ERR_PNPM_[A-Z0-9_]+/g) ?? [];
  if (codes.length === 0 || codes.some((code) => code !== "ERR_PNPM_FETCH_404")) return null;
  const lower = text.toLowerCase();
  const named = declared.filter((name) => lower.includes(`${name.toLowerCase()} is not in the npm registry`)
    || lower.includes(`/${name.toLowerCase().replace("/", "%2f")}: not found`));
  return named.length === 0 ? null : named;
}

/**
 * THE TREE THAT STARTS WITHOUT PACKAGES NO REGISTRY HOLDS (#4321): link what the clone has (nothing is written to the clone, as everywhere here)
 * and answer a `note` for the reviewer's order instead of a refusal. The reviewer's evidence for such a repository is its `checks` job, which
 * lays the repository over the core, so "cannot install" is not "cannot review". A link that fails is still a refusal.
 * @param given the tree, the clone it takes packages from, and the packages no registry holds
 * @param given.fs the file system the tree is read through
 * @param given.path the tree's path
 * @param given.repoRoot the clone's path
 * @param given.unpublished the declared packages no registry holds
 */
export function startWithoutThem({ fs, path, repoRoot, unpublished }: { fs: LinkFs; path: string; repoRoot: string; unpublished: string[]; }): string | { note: string; } {
  const linked = linkCloneEntries({ fs, path, modules: `${repoRoot}/node_modules` });
  if (linked !== null) return linked;
  return { note: `Dependencies were NOT installed in this checkout: ${namedList(unpublished)} ${unpublished.length === 1 ? "is" : "are"} declared by the `
    + "repository's `package.json` and not published to any registry, so `pnpm install` cannot succeed here and what is in `node_modules` is partial. "
    + "Do not run the Acceptance command here and do not try to install: judge the Acceptance from the repository's `checks` run on the pull "
    + "request's head (`gh pr checks`), and SAY SO in the verdict." };
}

/**
 * The refusal when the tree's links could not be cleared before the install, else `null`.
 * @param fs the file system the tree is read through
 * @param path the tree's path
 */
export function clearedBeforeInstall(fs: LinkFs, path: string): string | null {
  try {
    clearLinks(fs, `${path}/node_modules`);
    return null;
  } catch (err) {
    return `could not clear the links in ${path}/node_modules before installing: ${firstLine(err)}`;
  }
}

/** What a tree's `node_modules` (`modules`) must lose before an install is made over it, through `fs`. */
function clearLinks(fs: LinkFs, modules: string): void {
  clearDanglingLinks(fs, modules);
  unlinkSharedDirectories(fs, modules);
}

/**
 * REMOVE THE LINKS A `pnpm install` WOULD WRITE THROUGH (HEY-10): `.bin`, the store and a whole `@scope` linked by an earlier head are the
 * CLONE's directories, so the shims, store entries and scoped packages of an install in the tree would land in the checkout every reviewer
 * shares. A link to one package is left: pnpm replaces it and never writes into what it names.
 * @param fs the file system the tree is read through
 * @param modules the tree's `node_modules`
 */
function unlinkSharedDirectories(fs: LinkFs, modules: string): void {
  if (!fs.existsSync(modules)) return;
  for (const entry of fs.readdirSync(modules)) {
    if (entry === ".bin" || entry === PNPM_STORE || entry.startsWith("@")) unlinkIfLink(fs, `${modules}/${entry}`);
  }
}

/**
 * REMOVE THE LINKS OF A TREE'S `node_modules` THAT NO LONGER RESOLVE, and only those (#808). A tree laid before the clone was re-installed `--prod`
 * (#714) holds a link per clone entry, and the devDependencies' now point at nothing; `pnpm install` then `mkdir`s THROUGH the dangling `@rstest`
 * link and dies `ENOENT`, so the order was `UNDELIVERED` on every tick. `lstat` says link, `existsSync` (which follows it) says no. A link that
 * resolves, and anything that is not a link, is left alone: the install would otherwise re-fetch everything the clone still serves. Only ever
 * called with the TREE's `node_modules`, so what is removed is a link and never what it named.
 * @param fs the file system the tree is read through
 * @param modules the tree's `node_modules`
 */
function clearDanglingLinks(fs: LinkFs, modules: string): void {
  if (!fs.existsSync(modules)) return;
  for (const entry of fs.readdirSync(modules)) {
    const link = `${modules}/${entry}`;
    if (fs.lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink() && !fs.existsSync(link)) fs.rmSync(link, { force: true });
  }
}
