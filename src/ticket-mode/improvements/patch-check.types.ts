import type ts from "typescript";

/** One file before and after a patch. */
export type FileVersions = Readonly<{ before: string; after: string }>;

/** What one version of a text holds that the other does not. */
export type Insertion = Readonly<{ added: string }>;

/** The passage a patch adds, or why it may not be proposed. */
export type Checked = Readonly<{ passage: string; refusal: null } | { passage: null; refusal: string }>;

/** A parsed file with what the parser could not read of it, which the compiler keeps and does not declare. */
export type ParsedSource = ts.SourceFile & Readonly<{ parseDiagnostics: readonly unknown[] }>;

/** A node as one that may hold a text. */
export type TextualNode = ts.Node & Readonly<{ text?: string }>;
