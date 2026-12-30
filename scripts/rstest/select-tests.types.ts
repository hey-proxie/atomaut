import type { Declarations, ImporterMap, Origin, Place, Reach, SelectedTest, SourceAt, SourceText } from "./index.types.ts";

export type SelectionInput = { changed: readonly string[]; testFiles: readonly string[]; importers: ImporterMap; sources: readonly SourceText[]; declarations?: Declarations };

/** What a test reads of the tree: all of it, or some directories of it. */
export type TreeReach = "tree" | Place[];

export interface Readers { testFiles: readonly string[]; importers: ImporterMap; sources: readonly SourceText[]; touched: readonly string[]; treeContent: readonly string[] }

/** A test, or a file that reads the tree, and why it is selected: the reason it is shown to the person who runs the check. */
export type TreeReader = Pick<SelectedTest, "file" | "why">;

/** A rule that says which paths fall back to the whole suite, and why. */
export interface FallbackRule { matches: (path: string) => boolean; why: string }

/** What a change reaches by import or name, and by declaration. */
export type Followed = Readonly<{ reached: Map<string, Reach>; byDeclaration: Map<string, Origin> }>;

/** The inputs that decide what a test file reads of the tree. */
export interface TestReachInput { wide: boolean; usesHelper: boolean; readingModules: readonly string[]; sourceAt: SourceAt }
