/**
 * The identifiers a parsed module's reachable top-level statements use.
 */
import type * as typescriptModule from "typescript";
import type { Node, SourceFile } from "typescript";

import type { StatementFacts } from "./referenced-names.types.ts";

/**
 * What `referencedNames` needs of each top-level statement, read off the tree once per parse, since `reachableScope` asks again at every step of its fixpoint. It is keyed on the parsed source, so a changed file can never read an old answer. Import and export declarations are not counted here: they bind or list a name and run nothing.
 */
const statementFacts: WeakMap<SourceFile, StatementFacts[]> = new WeakMap();

/**
 * @param ts the TypeScript module
 * @param source the parsed file
 * @param kept the names reached in the file, or null for the entry, where all of it runs
 */
export function referencedNames(ts: typeof typescriptModule, source: SourceFile, kept: Set<string> | null): Set<string> {
  const scanned = topLevelStatements(ts, source).filter((statement) => isScanned(statement, kept));
  return new Set(scanned.flatMap(({ identifiers }) => [...identifiers]));
}

function isScanned({ isGuard, functionName, isFunction }: StatementFacts, kept: Set<string> | null): boolean {
  if (kept === null) return true;
  if (isGuard) return false;
  return !isFunction || (functionName !== null && kept.has(functionName));
}

function topLevelStatements(ts: typeof typescriptModule, source: SourceFile) {
  const held = statementFacts.get(source);
  if (held !== undefined) return held;
  const facts: StatementFacts[] = [];
  ts.forEachChild(source, (statement) => {
    if (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) return;
    facts.push(statementFactsOf(ts, statement, source));
  });
  statementFacts.set(source, facts);
  return facts;
}

function statementFactsOf(ts: typeof typescriptModule, statement: Node, source: SourceFile): StatementFacts {
  const isFunction = ts.isFunctionDeclaration(statement);
  return {
    identifiers: identifiersIn(ts, statement), isGuard: isEntryGuard(ts, statement, source), isFunction,
    functionName: isFunction && statement.name ? statement.name.text : null,
  };
}

function identifiersIn(ts: typeof typescriptModule, statement: Node): string[] {
  const identifiers: string[] = [];
  const collect = (node: Node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isIdentifier(node)) identifiers.push(node.text);
    ts.forEachChild(node, collect);
  };
  collect(statement);
  return identifiers;
}

/**
 * A top-level `if` whose condition reads `import.meta.url` runs its body only when the module is the entry, so nothing in it is reached by an import.
 * @param ts the TypeScript module
 * @param node the top-level statement
 * @param source the parsed file
 */
function isEntryGuard(ts: typeof typescriptModule, node: Node, source: SourceFile) {
  return ts.isIfStatement(node) && node.expression.getText(source).includes("import.meta.url");
}
