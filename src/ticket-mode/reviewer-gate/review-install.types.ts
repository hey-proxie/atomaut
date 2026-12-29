import type { LinkFs } from "./index.types.ts";
/** The shared facts of `installIntoTree` (`reviewer-gate-sync/tree-install.ts`) and its async form: the tree, the clone it takes packages from, what the tree declares and what the clone lacks. */
export type TreeInstallFacts = { fs: LinkFs; path: string; repoRoot: string; declared: string[]; missing: string[]; };

/**
 * The install `linkKeyedDependencies` (`reviewer-gate-sync.ts`) makes, as a seam so a test can count it, fail it or fake what it writes.
 */
export type TreeInstall = (run: {cwd: string, args: string[]}) => void;

/** A tree's install, answering a promise: it rejects on a non-zero exit with the child's output on the error. */
export type TreeInstallAsync = (run: { cwd: string; args: string[]; }) => Promise<void>;

/** One program the tick runs for a tree's `ui/` package: `pnpm <args>` in `cwd`. */
export type UiStep = { cwd: string; args: string[]; };

/** The facts of a tree whose packages lack a published version: its file system, its path, its clone's root, and the names that are missing. */
export type LackingFacts = { fs: LinkFs; path: string; repoRoot: string; missing: string[] };

/** A tree's file system, its path and its clone's root. */
export type TreeFacts = { fs: LinkFs; path: string; repoRoot: string };

/** A tree's facts with the packages that are not published. */
export type UnpublishedFacts = { fs: LinkFs; path: string; repoRoot: string; unpublished: string[] };

/** A note a reviewer's answer carries. */
export type InstallNote = { note: string };

/** What a failed install throws, as far as its text is read. */
export type InstallFailure = { stdout?: unknown; stderr?: unknown; message?: unknown };
