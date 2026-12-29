/** A file of the tree as TypeScript reads it, so a `gh` named in a comment is not taken for code. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";

export const isString = (node: ts.Node): node is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral =>
  ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);

export function parse(root: string, file: string): ts.SourceFile {
  return ts.createSourceFile(file, readFileSync(join(root, file), "utf8"), ts.ScriptTarget.Latest, true);
}
