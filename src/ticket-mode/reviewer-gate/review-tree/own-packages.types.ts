import type { LinkResult, TreeAndClone } from "../index.types.ts";
import type { TreeInstallAsync } from "./review-install.types.ts";
/** A tree and its clone, what installs into the tree, and the step that links the tree to the clone instead. */
export type PackageSteps = TreeAndClone & { install: TreeInstallAsync; linkFromClone: () => Promise<LinkResult | null>; };

/** The failure an own install ended with: the error it threw. */
export type InstallFailure = { failure: unknown };

/** The work a test runs while nothing under a folder can be written. */
export type ReadOnlyWork = () => Promise<void> | void;

/** How a test's failing world is set up: its tree, its clone, and the lockfile it declares. */
export type FailingWorldOptions = { tree: string; clone: string; declared?: string };

/** How a test's lockfile world is set up: which lockfiles the tree, its clone, and their ui packages have. */
export type LockfileOptions = { tree?: string; clone?: string; installed?: string; treeUi?: string; cloneUi?: string };

/** The directory of a test, and the clone and review tree in it. */
export type World = { dir: string; clone: string; tree: string };
