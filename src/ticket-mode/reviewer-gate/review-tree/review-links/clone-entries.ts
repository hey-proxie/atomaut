/**
 * Every entry of the clone's `node_modules` linked into the tree's.
 *
 * @module
 */

import { firstLine } from "../../../../agents/herdr-agents.ts";
import type { LinkFs } from "../../index.types.ts";
import type { CloneEntriesRequest, TreeModules } from "./clone-entries.types.ts";
import { isLinkableEntry, relink } from "./tree-symlinks.ts";

/**
 * Link every entry of the clone's `node_modules` into the tree's, but for its dotfiles ({@link PNPM_STORE} and `.bin` excepted); `null` when it has none.
 *
 * Reads the names of the clone's `node_modules` (`modules`) and links them into the tree at `path`, all through `fs`.
 */
export function linkCloneEntries({ fs, path, modules }: CloneEntriesRequest): string | null {
  return fs.existsSync(modules) ? linkEntriesOrRefusal(fs, { path, modules }) : null;
}

function linkEntriesOrRefusal(fs: LinkFs, { path, modules }: TreeModules): string | null {
  try {
    linkEntries(fs, { path, modules });
    return null;
  } catch (error) {
    return `could not link dependencies into ${path}/node_modules: ${firstLine(error)}`;
  }
}

function linkEntries(fs: LinkFs, { path, modules }: TreeModules): void {
  fs.mkdirSync(`${path}/node_modules`, { recursive: true });
  for (const entry of fs.readdirSync(modules)) {
    if (isLinkableEntry(entry)) relink(fs, `${modules}/${entry}`, `${path}/node_modules/${entry}`);
  }
}
