import type ts from "typescript";

import type { OldTexts } from "./declaration-graph.types.ts";



/** The checkout to follow declarations in. `newTexts` stands in for what the checkout holds, to replay a change that is not the newest. */
export interface Declarations { root: string; oldTexts: OldTexts; newTexts?: OldTexts }

/** The declaration a reach started from. */
export interface Origin { changed: string; name: string }

/** One top-level declaration or statement. `name` is null for a load effect. */
export interface Unit {
  name: string | null;
  refs: Set<string>;
  /** The specifiers of the `import()` calls in it. */
  dynamic: string[];
  /** The relative path literals in it. */
  paths: string[];
  /** The module paths it assembles from parts. */
  built: string[];
  /** Every string literal in it. */
  words: string[];
  start: number;
  end: number;
  /** A variable whose initializer is a call, a `new` or an `await`. */
  callsAtLoad: boolean;
}

/** A name bound by an import: `imported` is `*` for a namespace. */
export interface Binding { from: string; imported: string }

/** `export { imported as exported } from`, and `export * from` as `*` to `*`. */
export interface Reexport { from: string; imported: string; exported: string }

export interface FileUnits<Read extends Unit = Unit> {
  units: Read[];
  imports: Map<string, Binding>;
  reexports: Reexport[];
  /** Where each `from "..."` specifier stands: an import or re-export is followed as one, and is no string that names the file. */
  specifiers: Array<[number, number]>;
  /** Local name to the names it is exported under. */
  exportedAs: Map<string, string[]>;
}

/** Every file mapped to the files that import it directly, all paths relative to the repository root with `/` separators. */
export type ImporterMap = ReadonlyMap<string, readonly string[]>;

/** The files a graph is built from: their repo-relative path, their text with comments blanked, and the text as written, for what parses it. */
export interface SourceText { path: string; text: string; raw: string }

/** How a file reaches a changed one: the changed file it started from, and the files between (importer first, the changed file last). */
export interface Reach { changed: string; via: readonly string[]; kind: "imports" | "names" }

/** `dir` is repo-relative (`""` is the root). `open` covers everything under it, at any depth; otherwise only its direct children. */
export interface Place { dir: string; open: boolean }

/** A file as the evaluator reads it: where it is, and its parsed text with names resolved within it. */
export interface Module { path: string; file: ts.SourceFile; checker: ts.TypeChecker }

/** The module a relative `specifier` of `from` names, or undefined. */
export type Importing = (from: string, specifier: string) => Module | undefined;

/** The source of a repo-relative path, when the selection holds it. */
export type SourceAt = (path: string) => SourceText | undefined;

/** One reason the whole suite runs: the changed path, and why the import graph cannot judge it. */
export interface Fallback { path: string; why: string }

/** One selected test, with the reason a reader can check. `readsTree` is set when the tree-reader rule alone chose it. */
export interface SelectedTest { file: string; why: string; readsTree?: true }

/** The test files that cover the change, or the reasons the whole suite must run. */
export type TestSelection =
  | { kind: "fallback"; fallbacks: Fallback[] }
  | { kind: "selected"; tests: SelectedTest[]; unreached: string[] };

/** The lint scope: the changed files ESLint has a config for, or the whole tree when a lint input changed. */
export type LintScope = { kind: "fallback"; fallbacks: Fallback[] } | { kind: "files"; files: string[] };
