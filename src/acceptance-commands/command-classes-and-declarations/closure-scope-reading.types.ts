import type { TypescriptResolution } from "../../lib/source-reading/resolve-typescript.types.ts";

/** One top-level statement of a module, as the closure walk reads it: the names it uses, and whether it is the entry guard or a function. */
export type StatementFacts = { identifiers: string[], isGuard: boolean, functionName: string | null, isFunction: boolean };

/** A file's text, and the same text with its comments blanked. */
export type SourceText = { text: string, codeOnly: string };

/** An entry's text with its comments blanked, and the file it is: the name says which grammar (`.tsx`, say) the parser reads it by. */
export type EntryCode = Readonly<{ codeOnly: string; fileName: string; }>;

/** The code that can run in one file for the names reached, with its string content blanked, and the identifiers it uses. */
export type ScopeReading = { scope: string; codeScope: string; referenced: Set<string> | null; };

/** A scope's answer as the memo keeps it: its reading, and the pattern matches already run against it, by pattern index. */
export type ScopeAnswer = ScopeReading & { matches: Map<number, RegExpExecArray | null>; };

/** The file, its text with comments blanked, and the names reached in it, which decide one scope. */
export type ScopeVisit = { file: string; codeOnly: string; names: Set<string>; isEntry: boolean; };

/** The parse of one file: the memo it is kept in, the TypeScript module, the file's name and its text with comments blanked. */
export type ParsedSourceRequest = { memo: ClosureMemo; ts: typeof import("typescript"); file: string; codeOnly: string; };

/** A module read for the names an importer uses from it: its text with comments blanked, its name, the names, and the memo. */
export type ReachableScopeRequest = { codeOnly: string; fileName: string; imported: Set<string>; memo?: ClosureMemo; };

/** The parsed module and the names reached in it, from which the bodies that cannot run are blanked. */
export type UnkeptBlankRequest = { ts: typeof import("typescript"); source: import("typescript").SourceFile; codeOnly: string; kept: Set<string>; };

/** The state a walk over one parsed module keeps while it finds the bodies that cannot run. */
export type UnkeptScan = { ts: typeof import("typescript"); source: import("typescript").SourceFile; kept: Set<string>; bodies: [number, number][]; };

/** A node that may carry a body, as a function or method does. */
export type NodeWithBody = { body?: import("typescript").Node };

/** The pattern matches already run against one scope, by pattern index. */
export type MatchCache = { matches: Map<number, RegExpExecArray | null>; };

/** One pattern to run against a text, by its index in the list. */
export type PatternQuery = { index: number; pattern: RegExp; text: string; };

/** A file an import reaches, and the names that import binds. */
export type ClosureEdge = { target: string; names: Set<string>; };

/** The options a memo is made with: a parser to use instead of resolving `typescript`, when the caller already knows it. */
export type ClosureMemoOptions = { parser?: TypescriptResolution; };

/**
 * `visited` is every file each entry's walk read, so an entry's answer can only change if one of those did, which is what lets a caller reuse it. `parser` is the answer to use instead of resolving `typescript` from this process's cwd, for a caller that knows it has none.
 */
export type ClosureMemo = { sources: Map<string, SourceText>; parsed: Map<string, import("typescript").SourceFile>; scopes: Map<string, ScopeAnswer>; edges: Map<string, ClosureEdge[]>; texts: Map<string, string>; visited: Map<string, Set<string>>;
  parser?: TypescriptResolution };

/** The `typescript` module once it is loaded, or nothing while it has not been looked for. */
export type TypescriptCache = { resolution?: TypescriptResolution };
