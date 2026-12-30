import type { LinkFs, LinkResult } from "../index.types.ts";
import type { TreeInstallAsync } from "../review-tree/review-install.types.ts";

/** A review tree, the clone it takes packages from, and what links and installs them. */
export type TreeLinking = { path: string; repoRoot: string; fs: LinkFs; install: TreeInstallAsync; };

/** The tree and clone whose dependencies are linked, with the filesystem and installer they use when they are not the real ones. */
export type ReviewTreeLinkRequest = { path: string; repoRoot: string; fs?: LinkFs; install?: TreeInstallAsync; };

/** The tree and clone whose keyed dependencies are linked or installed. */
export type KeyedDependenciesRequest = { path: string; repoRoot: string; fs: LinkFs; install?: TreeInstallAsync; };

/** The answer of a keyed install that failed. */
export type KeyedInstallFailure = { answer: LinkResult | null; };

/** The tree whose `ui/` steps are run, with the filesystem they are read through and the installer that runs them. */
export type UiToolingRequest = { path: string; fs: LinkFs; install: TreeInstallAsync; };

/** A note on a dependency step: the tree starts, and the note goes in the reviewer's order. */
export type LinkNote = { note: string; };
