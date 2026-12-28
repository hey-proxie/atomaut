import type ts from "typescript";

/** Where a file's export comes from: a `const` of its own, or another file's `name`. */
export type ExportSource = { declaration: ts.VariableDeclaration } | { specifier: ts.Expression; name: string };
