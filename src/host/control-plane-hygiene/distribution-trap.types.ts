/** One workspace package: its folder, its name, and whether its root export points into `dist`. */
export type WorkspacePackage = { dir: string, name: string, rootExportsDist: boolean };

/** The report on per-worktree `dist` folders that another package imports by name. */
export type DistributionTrap = { checked: number; importedByOthers: number; exposed: WorkspacePackage[]; protectedByRoot: boolean; };

/** The inputs of the packages named by an import: the repository root, the packages, and the files the grep matched. */
export type PackagesNamedIn = { repoRoot: string; packages: WorkspacePackage[]; rgOut: string[]; };
