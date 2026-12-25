/**
 * THE IN-MEMORY PROJECT TREE, FOR A UNIT TEST THAT READS A REGION: it answers the two git listings a Region is read against, so no test starts `git` for them.
 * It stands in through the seams the two readers already have (`standInRootListing`, `standInTrackedListing`); `project-tree.e2e.test.ts` holds it to a real repository.
 */
import { standInRootListing } from "./root-file-reading.ts";
import { standInTrackedListing } from "../specs/region-paths.ts";

/** A repository as these two readers see it: the tracked paths, and whether a commit holds them. It has no `origin/main`. */
export type ProjectTree = { tracked: readonly string[]; committed: boolean };

/**
 * Stands the tree in for both listings of this process.
 * @param tree the repository to stand in
 */
export function standInProjectTree(tree: ProjectTree): void {
  standInTrackedListing(() => tree.tracked.map((path) => `${path}\n`).join(""));
  standInRootListing((_repo, ref) => rootListingOf(tree, ref));
}

/**
 * What `git ls-tree <ref> --` prints: a `blob` line for each file at the root and a `tree` line for each directory.
 * @param tree the repository
 * @param tree.tracked its tracked paths
 * @param tree.committed whether a commit holds them; without one `git ls-tree` fails, as git does
 * @param ref the ref asked about
 */
function rootListingOf({ tracked, committed }: ProjectTree, ref: string): string {
  if (!committed || ref !== "HEAD") throw Object.assign(new Error(`fatal: Not a valid object name ${ref}`), { status: 128 });
  const entries = new Map(tracked.map((path) => [path.split("/")[0], path.includes("/") ? "040000 tree" : "100644 blob"]));
  return [...entries].map(([name, kind]) => `${kind} 0000000000000000000000000000000000000000\t${name}\n`).join("");
}

/** The tree the region-overlap claim tests always had: their fixture project and one file in each top-level directory, added and never committed. */
export const REGION_FIXTURE_TREE: ProjectTree = { committed: false, tracked: [".agent-org/project.json", ".agent-org/roles/sessions.json",
  "packages/tracked", "scripts/tracked", "docs/tracked", ".github/tracked", ".claude/tracked"] };
