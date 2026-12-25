import type { LinkFs, LinkResult } from "./index.types.ts";

/** Which of the two dependency steps a review tree takes: `hybrid` is {@link linkReviewDependencies}, and `keyed` is `linkKeyedDependencies` in `reviewer-gate-sync.ts`. */
export type DependencyStep = "hybrid" | "keyed";

/** What `keyedPlan` finds: the answer when the manifest cannot be read, else the names the tree declares and those the clone lacks. */
export type KeyedPlan = { answer: LinkResult; } | { names: string[]; missing: string[]; modules: string; };

/** A tree's `node_modules`, linked into from the clone's, with the tree's own source link to make. */
export type OwnSourceLink = { target: string | null; modules: string; name: string; };

/** The filesystem and the tree whose `node_modules` the clone's entries are linked into. */
export type CloneEntriesRequest = { fs: LinkFs; path: string; modules: string; };

/** A tree and the `node_modules` directory its entries are linked into. */
export type TreeModules = { path: string; modules: string; };

/** The tree and clone a review's links are made for, with the filesystem they go through when it is not the real one. */
export type LinkReviewRequest = { path: string; repoRoot: string; fs?: LinkFs; };

/** A tree, its clone and the `node_modules` the links go into. */
export type TreeRootLinks = { path: string; repoRoot: string; modules: string; };

/** A tree package's link: the directory it is at, and the `node_modules` and name it is linked under. */
export type TreePackageLink = { target: string; modules: string; name: string; };

/** A tree and its clone, with the directories a workspace link leads into. */
export type PackageModulesRequest = { path: string; repoRoot: string; packagesDirs: string[]; };

/** The tree's packages that the tick gave nothing to, and the ones it did give. */
export type UngivenModules = { path: string; treePackages: Map<string, string>; given: Set<string>; };

/** A package of the tick's checkout, which the tree's same-named package is given the `node_modules` of. */
export type TickPackage = { path: string; repoRoot: string; packagesDirs: string[]; treePackages: Map<string, string>; dir: string; };

/** Where one package's `node_modules` is linked from and to, with what a workspace link needs. */
export type PackageModulesWhere = { from: string; to: string; path: string; packagesDirs: string[]; treePackages: Map<string, string>; };

/** One entry of a package's `node_modules`, with the names already linked under it. */
export type PackageModulesEntry = { fs: LinkFs; where: PackageModulesWhere; entry: string; wanted: Set<string>; };

/** One entry of a package's `node_modules` that the tree may have from an earlier head. */
export type StalePackageEntry = { fs: LinkFs; to: string; entry: string; wanted: Set<string>; };

/** Where the tree's `node_modules` is, and the workspace links it may hold. */
export type StaleLinksWhere = { modules: string; packagesDirs: string[]; };

/** What the tree still names: its packages by name, and the registry entries kept. */
export type StaleLinksKept = { wanted: Map<string, string>; kept: string[]; };

/** Whether a name under a scope is linked. */
export type IsLinkedChild = (child: string) => boolean;

/** Where the tick's checkout keeps its `node_modules`, the tree's, and the workspace links. */
export type ThirdPartyLinks = { primary: string; modules: string; packagesDirs: string[]; };
