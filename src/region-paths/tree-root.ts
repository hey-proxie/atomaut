/**
 * The root of the tree a pull request is in (HEY-393): its files and folders, which say what in a Region is a path of THAT repository. Without it a Region was read against the folders of the board's own project.
 */

/** The names at a tree's root, as the one Region reader takes them. */
export type TreeRoot = Readonly<{ rootFiles: Set<string>; rootDirs: readonly string[] }>;

/** One entry of `git ls-tree -z`: `<mode> <type> <object>\t<name>`. */
const ENTRY = /^\d+ (blob|tree) [0-9a-f]+\t(.+)$/;

/**
 * The root of the tree `git` runs in, at those of `refs` that can be read. Where none names anything it is empty, and the reader asks the project's checkout, as it did.
 * @param git runs one git command in the tree
 * @param refs the refs to list
 * @param rootFiles the files at the root, when the caller has listed them
 */
export function readTreeRoot(git: (args: string[]) => string, refs: readonly string[], rootFiles?: Set<string>): Partial<TreeRoot> {
  const read = treeRootOf(refs.map((ref) => listingOf(git, ref)));
  const root = read.rootFiles.size === 0 && read.rootDirs.length === 0 ? {} : read;
  return rootFiles ? { ...root, rootFiles } : root;
}

/**
 * The root the `listings` of `git ls-tree -z <ref>` name between them: a pull request's head and its base, so a file or folder it deletes is still a path. PURE.
 * @param listings what git printed, one for each ref
 */
export function treeRootOf(listings: readonly string[]): TreeRoot {
  const entries = listings.flatMap((listing) => listing.split("\0")).map((line) => ENTRY.exec(line)).filter((entry) => entry !== null);
  const named = (type: string): string[] => [...new Set(entries.filter((entry) => entry[1] === type).map((entry) => entry[2]))];
  return { rootFiles: new Set(named("blob")), rootDirs: named("tree") };
}

function listingOf(git: (args: string[]) => string, ref: string): string {
  try {
    return git(["ls-tree", "-z", ref]);
  } catch {
    return "";
  }
}
