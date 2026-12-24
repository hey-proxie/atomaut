/**
 * What a review tree's `package.json` files declare: the filesystem seam the links are read through (`LinkFs`), and the packages a tree names, by the name each
 * declares (`declaredPackages`, `declaredLinks`, `workspacePackages`).
 */

import { firstLine } from "../../../agents/herdr-agents.ts";

/**
 * The filesystem calls {@link linkReviewDependencies} makes, so a test can hand it a fake; the default is the real one.
 */
export type LinkFs = Pick<typeof import("node:fs"), "existsSync" | "readFileSync" | "mkdirSync" | "readdirSync" | "lstatSync" | "readlinkSync" | "symlinkSync" | "rmSync">;

/** npm's name rule, scoped or not: what a review tree may link. A name that is a path (`../escape`) is none. */
const LINKABLE_NAME = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/;

/** {@link declaredLinks} of the tree or clone at `path`, read through `fs`, and none when it has no `packages/` directory (the trailing slash makes a FILE of that name answer no). */
export function workspacePackages(fs: LinkFs, path: string): Map<string, string> {
  return fs.existsSync(`${path}/packages/`) ? declaredLinks(fs, path) : new Map();
}

/**
 * The packages `path`'s `package.json` declares as `dependencies` or `devDependencies` (not `peerDependencies`, which the installer of
 * a package supplies), by name with the range declared. A tree with NO manifest declares nothing; one whose manifest cannot be read is
 * not "declares nothing" -- that is a refusal, so an unreadable file never passes as a repository that needs no packages.
 *
 * @param fs the filesystem the manifest is read through
 * @param path the tree's path
 */
export function declaredPackages(fs: LinkFs, path: string): { packages: Record<string, string>; } | { unreadable: string; } {
  const file = `${path}/package.json`;
  return fs.existsSync(file) ? readDeclaredPackages(fs, file) : { packages: {} };
}

function readDeclaredPackages(fs: LinkFs, file: string): { packages: Record<string, string>; } | { unreadable: string; } {
  try {
    const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
    return { packages: { ...manifest.devDependencies, ...manifest.dependencies } };
  } catch (err) {
    return { unreadable: `${file} cannot be read as a manifest (${firstLine(err)})` };
  }
}

/**
 * The packages of `path`'s tree as `name -> directory`, where the name is the one `packages/<directory>/package.json` DECLARES (#3201): since the
 * split the directory is not the name (`nvda-worker` is `@a11ign/screenreader-worker`, `cli` is the unscoped `a11ign`). An entry with no manifest, a
 * manifest that does not parse, or one with no linkable name is SKIPPED and not an error: `packages/README.md` is the live case, and a tree that is
 * otherwise right must still be given its dependencies.
 *
 * @param fs the filesystem the manifests are read through
 * @param path the tree's path
 */
export function declaredLinks(fs: LinkFs, path: string): Map<string, string> {
  const links = new Map();
  for (const dir of fs.readdirSync(`${path}/packages`)) {
    const name = manifestName(fs, `${path}/packages/${dir}/package.json`);
    if (name !== null && LINKABLE_NAME.test(name)) links.set(name, dir);
  }
  return links;
}

/**
 * The `name` of the manifest at `file`, or `null` for one that is absent (a file where a directory was expected included), unparseable or nameless.
 * That `null` is the documented skip, not a swallowed fault: nothing here can say a package is wrong, only that it declares no name to link.
 *
 * @param fs the filesystem the manifest is read through
 * @param file the manifest's path
 */
export function manifestName(fs: LinkFs, file: string): string | null {
  try {
    const { name } = JSON.parse(fs.readFileSync(file, "utf8"));
    return typeof name === "string" ? name : null;
  } catch {
    return null;
  }
}
