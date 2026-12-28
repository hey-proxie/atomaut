import type ts from "typescript";

export type ImportedName = ts.ImportSpecifier | ts.ImportClause | ts.NamespaceImport;

export type Finding = "repository" | "unknown";

/** Where a trace stands. */
export interface Trail {
  /** Whether this expression is where the path starts, not a segment under it. */
  startsPath: boolean;
  bindings: number;
  /** The properties asked of the value being followed, outermost first: `paths.cli` asks `cli`. */
  properties: readonly string[];
  /** The local functions being followed into, whose parameters are the arguments the call already followed. */
  calls: readonly ts.Node[];
}

/** The file a function parses, and the checker that reads it. */
export interface ParsedSource { file: ts.SourceFile; checker: ts.TypeChecker }

/** A source text and the file parsed from it, under its `name`, for a compiler host that holds that one file. */
export interface HostSource { name: string; text: string; file: ts.SourceFile }
