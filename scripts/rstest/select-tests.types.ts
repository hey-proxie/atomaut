import type { Declarations, ImporterMap, Origin, Place, Reach, SelectedTest, SourceAt, SourceText } from "./index.types.ts";

export type SelectionInput = { changed: readonly string[]; testFiles: readonly string[]; importers: ImporterMap; sources: readonly SourceText[]; declarations?: Declarations };

/** What a test reads of the tree: all of it, or some directories of it. */
export type TreeReach = "tree" | Place[];

export interface Readers { testFiles: readonly string[]; importers: ImporterMap; sources: readonly SourceText[]; touched: readonly string[]; treeContent: readonly string[] }

/** A test, or a file that reads the tree, and why it is selected: the reason it is shown to the person who runs the check. */
export type TreeReader = Pick<SelectedTest, "file" | "why">;

/** The tests that list a folder holding a changed path, and the changed paths so listed. */
export type FolderReading = Readonly<{ readers: TreeReader[]; listed: ReadonlySet<string> }>;

/** What one changed path reaches. */
export type ReachOf = (path: string, searched: readonly SourceText[]) => ReadonlyMap<string, Reach>;

/** A rule that says which paths fall back to the whole suite, and why. */
export interface FallbackRule { matches: (path: string) => boolean; why: string }

/** What a change reaches by import or name, and by declaration. */
export type Followed = Readonly<{ reached: Map<string, Reach>; byDeclaration: Map<string, Origin>; tested: ReadonlySet<string> }>;

/** What a change reaches, and the changed paths a test lists. */
export type Accounting = Followed & Pick<FolderReading, "listed">;

/** The changed files something was found to read: by any import or name, by a test, or by a listing. */
export type Known = Readonly<{ reachedFrom: ReadonlySet<string>; tested: ReadonlySet<string>; listed: ReadonlySet<string> }>;

/** The inputs that decide what a test file reads of the tree. */
export interface TestReachInput { wide: boolean; usesHelper: boolean; readingModules: readonly string[]; sourceAt: SourceAt }
