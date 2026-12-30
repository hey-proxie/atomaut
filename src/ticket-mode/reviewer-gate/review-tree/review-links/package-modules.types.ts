import type { LinkFs } from "../../index.types.ts";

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
