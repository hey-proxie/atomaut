import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { worktreeResolution, resolutionLine, RESOLUTION } from "../lib/worktree-resolution.ts";
import { compareCodeUnits } from "../org-health/code-unit-order.ts";
import type { ReadText } from "./worktree-owner-file.types.ts";
import type { PackageName, Resolution, ScopeReads } from "./worktree-scopes.types.ts";

/** The scope this repo's own tree is classified under when the tree shows none. */
const DEFAULT_SCOPE = "@hey-proxie";

/** Where a registry install sits: pnpm's store, a dependency and not this tree's source. */
const PNPM_STORE = "/node_modules/.pnpm/";

/** The line a reader must act on comes first. */
const SEVERITY: string[] = [RESOLUTION.OTHER_CHECKOUT, RESOLUTION.STALE_COPY, RESOLUTION.OWN_PACKAGES, RESOLUTION.NOTHING_LINKED];

/**
 * HEY-212: the resolution lines `worktree:whose` prints for `tree`, one per scope present, worst first then by scope name.
 * A third-party scope whose every link is a registry install under `node_modules/.pnpm/` is a dependency and not this tree's source,
 * and the stale-copy line would tell the reader to delete `node_modules` over `@types`: those scopes share one summary line.
 * `@hey-proxie` always keeps its own line.
 *
 * @param tree the worktree asked about
 * @param dependencies the filesystem reads, injectable
 * @returns the lines to print
 */
export function resolutionLines(tree: string, dependencies: ScopeReads = {}): string[] {
  const results = presentScopes(tree, dependencies).map((scope) => worktreeResolution(tree, { scope }));
  const lines = results.filter((result) => !isRegistryInstall(result)).toSorted(worstFirst).map((result) => resolutionLine(tree, result));
  const registry = results.filter(isRegistryInstall);
  return registry.length === 0 ? lines : [...lines, registryLine(tree, registry)];
}

/**
 * The scopes to classify: the root `package.json`'s scope when it has one, otherwise every `@scope` directory under `node_modules/`,
 * otherwise `@hey-proxie`, so a bare tree still prints the line it always did. A missing, unparsable or unscoped `package.json`
 * means "no root scope": the command is advisory and never throws.
 *
 * @param tree the worktree asked about
 * @param dependencies the filesystem reads, injectable
 * @returns the scopes, sorted
 */
export function presentScopes(tree: string, dependencies: ScopeReads = {}): string[] {
  const root = rootPackageScope(tree, dependencies);
  if (root !== null) return [root];
  const found = nodeModulesScopes(tree, dependencies);
  return found.length > 0 ? found : [DEFAULT_SCOPE];
}

/**
 * The scope of the root `package.json`'s `name`, or null.
 *
 * @param tree the worktree asked about
 * @param dependencies the filesystem reads, injectable
 * @returns the scope, or null when the file is missing, unparsable or unscoped
 */
function rootPackageScope(tree: string, dependencies: ScopeReads): string | null {
  const { exists = existsSync, read = (file: string) => readFileSync(file, "utf8") } = dependencies;
  const path = join(tree, "package.json");
  if (!exists(path)) return null;
  return scopeOfName(parsedName(readOrEmpty(read, path)));
}

/**
 * A file's text, or "" when it cannot be read: the command is advisory, so a `package.json` that is a directory or unreadable means "no root scope".
 *
 * @param read the file reader
 * @param path the file
 * @returns the text, or an empty string
 */
function readOrEmpty(read: ReadText, path: string): string {
  try {
    return read(path);
  } catch {
    return "";
  }
}

/**
 * The `name` of a `package.json`'s text.
 *
 * @param text the file's content
 * @returns the name, or undefined when the text does not parse
 */
function parsedName(text: string): unknown {
  try {
    return (JSON.parse(text) as PackageName).name;
  } catch {
    return undefined;
  }
}

/**
 * The scope of a package name.
 *
 * @param name a `package.json` name
 * @returns `@scope`, or null for an unscoped or non-string name
 */
function scopeOfName(name: unknown): string | null {
  return typeof name === "string" ? /^(@[^/]+)\//.exec(name)?.[1] ?? null : null;
}

/**
 * Every `@scope` directory under `tree`'s `node_modules/`.
 *
 * @param tree the worktree asked about
 * @param dependencies the filesystem reads, injectable
 * @returns the scope names, sorted; empty when there is no `node_modules`
 */
function nodeModulesScopes(tree: string, dependencies: ScopeReads): string[] {
  const { exists = existsSync, list = readdirSync } = dependencies;
  const modules = join(tree, "node_modules");
  if (!exists(modules)) return [];
  return listOrEmpty(list, modules).filter((name) => name.startsWith("@") && isDirectory(join(modules, name))).toSorted(compareCodeUnits);
}

/**
 * A directory's entry names, or none when it cannot be listed (a `node_modules` that is a file, say).
 *
 * @param list the directory lister
 * @param directory the folder whose entries are wanted
 * @returns the names
 */
function listOrEmpty(list: typeof readdirSync, directory: string): string[] {
  try {
    return list(directory).map(String);
  } catch {
    return [];
  }
}

/**
 * True when `path` is a directory, following links; false for a file or a dangling link.
 *
 * @param path the entry to test
 * @returns whether it is a directory
 */
function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Sort order for resolutions: most severe kind first, then scope name.
 *
 * @param left one resolution
 * @param right another resolution
 * @returns the comparison
 */
function worstFirst(left: Resolution, right: Resolution): number {
  return SEVERITY.indexOf(left.kind) - SEVERITY.indexOf(right.kind) || left.scope.localeCompare(right.scope);
}

/**
 * True for a third-party scope every one of whose entries is a copy resolved into pnpm's store.
 *
 * @param result a scope's resolution
 * @returns whether it is a registry install
 */
function isRegistryInstall(result: Resolution): boolean {
  return result.scope !== DEFAULT_SCOPE && result.kind === RESOLUTION.STALE_COPY
    && result.entries.every((entry) => entry.resolved?.includes(PNPM_STORE) === true);
}

/**
 * The one line for the scopes that are registry installs.
 *
 * @param tree the worktree asked about
 * @param registry the registry-install resolutions, at least one
 * @returns the line
 */
function registryLine(tree: string, registry: Resolution[]): string {
  const scopes = registry.map((result) => result.scope).join(", ");
  return `${tree}: ${registry.length} other scope(s) (${scopes}) resolve to registry installs under node_modules/.pnpm/ -- dependencies, not this tree's source.`;
}
