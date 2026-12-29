/** The tool's scripts as modules: each one's top-level functions, and the function a name means where it is used. */
import ts from "typescript";

import { present } from "../../lib/present.ts";
import { homeOf, linksOf, starsOf } from "./name-homes.ts";
import type { Home } from "./name-homes.types.ts";
import type { FunctionAt, Functions, Modules, Source } from "./seam-analysis.types.ts";
import { identifierText, isFunctionLike, parse } from "./source-syntax.ts";

export function modulesOf(scripts: Source[]): Modules {
  return new Map(scripts.map((script) => {
    const sf = parse(script);
    const fns = topLevel(sf);
    return [script.path, { file: script.path, sf, fns, declares: (name) => fns.has(name), links: linksOf(sf, script.path), stars: starsOf(sf, script.path) }];
  }));
}

const hasExportModifier = (node: ts.Node) =>
  (ts.getCombinedModifierFlags(node as ts.Declaration) & ts.ModifierFlags.Export) !== 0;

/**
 * The function a name means where it is used: its home and its node, or null for a name that is no function of the tool's.
 * @param modules the modules it is looked up in
 * @param from the name, and the module it is used in
 */
export function functionNamed(modules: Modules, from: Home): FunctionAt | null {
  const home = homeOf(modules, from);
  if (home === null) return null;
  const { fns } = present(modules.get(home.file), "the module that declares the name");
  return { ...home, node: present(fns.get(home.name), "the function the name means").node };
}

/**
 * A module's top-level callables, by name: function declarations and `const x = (...) =>` / function expressions.
 * @param sf the module's parsed source
 */
function topLevel(sf: ts.SourceFile): Functions {
  const listed = exportListNames(sf);
  const out: Functions = new Map();
  for (const st of sf.statements) addTopLevel(st, listed, out);
  return out;
}

function addTopLevel(st: ts.Statement, listed: Set<string>, out: Functions): void {
  if (ts.isFunctionDeclaration(st) && st.name) {
    out.set(st.name.text, { node: st, exported: hasExportModifier(st) || listed.has(st.name.text) });
  }
  if (!ts.isVariableStatement(st)) return;
  for (const declaration of st.declarationList.declarations) {
    const name = identifierText(declaration.name);
    if (name !== null && declaration.initializer && isFunctionLike(declaration.initializer)) {
      out.set(name, { node: declaration.initializer, exported: hasExportModifier(st) || listed.has(name) });
    }
  }
}

/**
 * Names listed in `export { a, b }` statements.
 * @param sf the module's parsed source
 */
function exportListNames(sf: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const st of sf.statements) {
    if (!ts.isExportDeclaration(st) || !st.exportClause || !ts.isNamedExports(st.exportClause)) continue;
    for (const element of st.exportClause.elements) names.add((element.propertyName ?? element.name).text);
  }
  return names;
}
