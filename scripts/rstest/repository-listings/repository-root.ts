/** Whether an expression, or a file anywhere, names the repository by itself. */

import ts from "typescript";

import { childrenOf } from "./syntax.ts";

/** The expressions that are the repository wherever they stand: this file's own place, the process's directory and the two helpers that answer a checkout. */
const ROOTED_EXPRESSION = /^(import\.meta\.(url|dirname|filename)$|process\.cwd\(\)$|(toolFile|judgedRoot)\()/;

const NAMES_ROOTED_EXPRESSION = /\bimport\.meta\.(url|dirname|filename)\b|\bprocess\.cwd\(\)|\b(toolFile|judgedRoot)\(/;

/** The names the tree gives an exported repository root (`HOME_CHECKOUT`, `SHIPPED_DIR`, `repoRoot`): a file that imports or destructures one can hand it to a walker's parameter. */
const ROOT_NAME = /((^|_)(ROOT|CHECKOUT|SRC|DIR)|Root|Checkout)$/;

/** Whether the file (`file` parsed, `text` as blanked) names the repository anywhere. */
export function hasRepositoryName(file: ts.SourceFile, text: string): boolean {
  const isBindingRootName = (node: ts.Node): boolean => {
    const bound = ts.isImportSpecifier(node) || ts.isBindingElement(node);
    return (bound && ROOT_NAME.test(node.name.getText())) || childrenOf(node).some(isBindingRootName);
  };
  return NAMES_ROOTED_EXPRESSION.test(text) || isBindingRootName(file);
}

/** Whether `node` is the repository by itself, whatever it is given. */
export function isRootedExpression(node: ts.Node): boolean {
  return (ts.isPropertyAccessExpression(node) || ts.isCallExpression(node)) && ROOTED_EXPRESSION.test(node.getText());
}
