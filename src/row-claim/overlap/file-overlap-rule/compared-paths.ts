/**
 * Which paths B4 compares at all: not a changeset, not an acceptance file, not a shared manifest at a repository's root.
 */

import { splitRegionEntry } from "../../../region-paths/region-entries.ts";
import { isAcceptancePath } from "../../../specs/acceptance-file.ts";
import type { PathPredicate } from "./compared-paths.types.ts";

/**
 * Changesets are excluded on both sides: two PRs each adding their own changeset do not collide, so treating them as a collision would block a dependency bump behind an unrelated script addition.
 * ADR 0044 excludes each pull request's own `.acceptance/` file for the same reason: a shared directory is no shared change.
 *
 * @param path the repo-relative path
 */
const isChangeset: PathPredicate = (path): boolean => path.startsWith(".changeset/") || isAcceptancePath(path);

/**
 * THE SHARED MANIFESTS AT A REPOSITORY'S ROOT, named once. Nearly every row edits one of them, and two pull requests
 * that each edit a different line merge cleanly while two that edit the same line conflict where the merge queue says so -- the
 * changeset's case one level up. A row whose Region is only manifests still has a Region, so it is not the empty-Region refusal.
 * ROOT ONLY: `packages/x/package.json` is another package's file and still collides ({@link isSharedManifest}).
 */
const SHARED_MANIFESTS: ReadonlySet<string> = new Set(["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"]);

/**
 * A repo-relative path that is a shared manifest at the ROOT of its repository (the key of a `<key>:` entry already stripped).
 *
 * @param path the repo-relative path
 */
const isSharedManifest = (path: string): boolean => SHARED_MANIFESTS.has(path);

/**
 * What B4 does not compare, on every side: a changeset or acceptance file, or a root shared manifest.
 *
 * @param path the repo-relative path
 */
export const isExcludedFromOverlap = (path: string): boolean => isChangeset(path) || isSharedManifest(path);

/**
 * The Region entries that count for B4: all of them but changesets and root shared manifests, which the merge queue settles.
 *
 * @param entries the Region entries, as written
 */
export const regionEntriesOf = (entries: string[]): string[] => entries.filter((entry) => !isExcludedFromOverlap(splitRegionEntry(entry).path));
