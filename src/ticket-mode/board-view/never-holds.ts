// @ts-check
/** module: the paths `tickets.neverHold` names (HEY-319) -- PURE. Like the rest of `board-view/`, it is sent to the browser as one script. */

/** What ends an entry that names a folder and everything under it. */
const BELOW = "/**";

/**
 * Whether the repository-prefixed `path` is one that `entries`, the board's `tickets.neverHold`, name. An entry is `<path>` or `<repo>:<path>`, and one with no repository applies to every repository. `<folder>/**` matches the folder's own claim
 * (`<folder>/`) and every path under it, and any other entry matches that one file. A claim wider than the folder is not matched, for the source in it. PURE.
 */
export function isNeverHeld(entries: readonly string[], path: string): boolean {
  const cut = path.indexOf(":");
  const [repository, inRepository] = [path.slice(0, cut), path.slice(cut + 1)];
  return entries.some((entry) => {
    const at = entry.indexOf(":");
    if (at !== -1 && entry.slice(0, at) !== repository) return false;
    const named = entry.slice(at + 1);
    return named.endsWith(BELOW) ? inRepository.startsWith(named.slice(0, -BELOW.length + 1)) : inRepository === named;
  });
}
