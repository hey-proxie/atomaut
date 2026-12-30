/**
 * The tree's root `node_modules`: the registry's entries linked to the tick's checkout, and what an earlier run linked and this one does not removed.
 *
 * @module
 */

import type { LinkFs } from "../../index.types.ts";
import type { IsLinkedChild, StaleLinksKept, StaleLinksWhere, ThirdPartyLinks } from "./root-modules.types.ts";
import { ensureRealDirectory,isLinkableEntry, isPointingIntoPackages, relink, unlinkIfLink } from "./tree-symlinks.ts";

/**
 * Remove what an earlier run linked and `wanted` no longer names: a package the PR removed or renamed, and an unscoped workspace link (the primary's
 * or this tree's). `kept` is the scopes' registry entries ({@link linkScope}), which are not workspace packages and so not in `wanted`. A scope that
 * is a real directory is the tree's own, so what neither names is removed from it, and the whole of it when neither names anything under it. `fs`
 * works on `modules`, and `packagesDirs` are where a workspace link leads.
 */
export function removeStaleLinks(fs: LinkFs, { modules, packagesDirs }: StaleLinksWhere, { wanted, kept }: StaleLinksKept) {
  const linked = new Set([...wanted.keys(), ...kept]);
  for (const entry of fs.readdirSync(modules)) {
    if (isOwnScope(fs, modules, entry)) removeStaleScoped(fs, `${modules}/${entry}`, (child) => linked.has(`${entry}/${child}`));
    else if (!wanted.has(entry) && isPointingIntoPackages(fs, `${modules}/${entry}`, packagesDirs)) fs.rmSync(`${modules}/${entry}`, { force: true });
  }
}

/** Whether `entry` of `modules`, read through `fs`, is a scope directory of the tree's own and not a link. */
function isOwnScope(fs: LinkFs, modules: string, entry: string): boolean {
  return entry.startsWith("@") && fs.lstatSync(`${modules}/${entry}`).isDirectory();
}

/** {@link removeStaleLinks} for one scope directory `scope` of the tree's own, over `fs`: what `isLinked` does not know goes. */
function removeStaleScoped(fs: LinkFs, scope: string, isLinked: IsLinkedChild): void {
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
export function linkThirdParty(fs: LinkFs, { primary, modules, packagesDirs }: ThirdPartyLinks): string[] {
  const scoped: string[] = [];
  for (const entry of fs.readdirSync(primary)) {
    if (entry.startsWith("@")) scoped.push(...linkScope(fs, { primary, modules, packagesDirs }, entry));
    else if (isLinkableEntry(entry) && !isPointingIntoPackages(fs, `${primary}/${entry}`, packagesDirs)) relink(fs, `${primary}/${entry}`, `${modules}/${entry}`);
  }
  return scoped;
}

/**
 * The registry's entries of one `scope` of the tick's root (`primary`), linked to the tick's own (#3816): they lead into `.pnpm`, not `packages/`, so
 * they are the store's like any third-party entry and a tree that lacks them dies at ERR_MODULE_NOT_FOUND before its Acceptance runs. An entry that
 * leads into `packagesDirs` is a workspace package and is the tree's to link by declared name ({@link declaredLinks}), so it is skipped here.
 * The scope under `modules` is never left as a link to the tick's: the workspace links under it would read the PRIMARY's source. Over `fs`.
 */
function linkScope(fs: LinkFs, { primary, modules, packagesDirs }: ThirdPartyLinks, scope: string): string[] {
  unlinkIfLink(fs, `${modules}/${scope}`);
  const registry = fs.readdirSync(`${primary}/${scope}`).filter((child) => !child.startsWith(".") && !isPointingIntoPackages(fs, `${primary}/${scope}/${child}`, packagesDirs));
  if (registry.length > 0) ensureRealDirectory(fs, `${modules}/${scope}`);
  for (const child of registry) relink(fs, `${primary}/${scope}/${child}`, `${modules}/${scope}/${child}`);
  return registry.map((child) => `${scope}/${child}`);
}
