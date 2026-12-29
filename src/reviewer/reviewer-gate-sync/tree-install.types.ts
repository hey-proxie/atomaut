import type { LinkFs } from "../../ticket-mode/reviewer-gate/index.types.ts";
import type { TreeInstall } from "../../ticket-mode/reviewer-gate/review-install.types.ts";

/** The inputs of installing the packages a clone lacks into the tree. */
export type InstallIntoTreeInputs = { fs: LinkFs; path: string; repoRoot: string; declared: string[]; missing: string[]; install: TreeInstall; };

/** The outcome of running a tree's install: finished, or failed with the error it threw. */
export type TreeInstallOutcome = { failed: false; } | { failed: true; error: unknown; };
