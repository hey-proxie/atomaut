import type { LinkFs } from "../../ticket-mode/reviewer-gate/index.types.ts";
import type { TreeInstall, TreeInstallFacts } from "../../ticket-mode/reviewer-gate/review-tree/review-install.types.ts";

/** The inputs of linking a keyed tree's dependencies from its repository's clone. */
export type KeyedLinkInputs = { path: string; repoRoot: string; fs?: LinkFs; install?: TreeInstall; };

/** The inputs of installing the packages a clone lacks into the tree. */
export type InstallIntoTreeInputs = TreeInstallFacts & { install: TreeInstall; };

/** The outcome of running a tree's install: finished, or failed with the error it threw. */
export type TreeInstallOutcome = { failed: false; } | { failed: true; error: unknown; };
