/**
 * Where a name used in one of the tool's modules is declared: followed through relative named imports and re-exports, so that a function split into a module of its own is still seen from the module that uses it.
 */
import ts from "typescript";
import { dirname, join, normalize } from "node:path";

/** A name in a module, by the module's repo-relative path. */
export type Home = Readonly<{ file: string; name: string }>;
/** The names a module takes from others: local or exported name -> where it says it comes from. */
export type Links = Map<string, Home>;

/** A module as the resolver reads it: what it declares, what it links to, and the modules it re-exports whole. */
export type Linked = Readonly<{ declares: (name: string) => boolean; links: Links; stars: readonly string[] }>;

/**
 * The relative names `sf` imports or re-exports, by the name they have in it.
 * @param sf the module's parsed source
 * @param path the module's repo-relative path
 */
export function linksOf(sf: ts.SourceFile, path: string): Links {
  return new Map(sf.statements.flatMap((st) => {
    const file = relativeTarget(st, path);
    return file === null ? [] : namedElements(st).map((e): [string, Home] => [e.name.text, { file, name: (e.propertyName ?? e.name).text }]);
  }));
}

/**
 * The modules `sf` re-exports whole, with `export * from`.
 * @param sf the module's parsed source
 * @param path the module's repo-relative path
 */
export function starsOf(sf: ts.SourceFile, path: string): string[] {
  return sf.statements.filter((st) => ts.isExportDeclaration(st) && st.exportClause === undefined)
    .map((st) => relativeTarget(st, path)).filter((file): file is string => file !== null);
}

function namedElements(st: ts.Statement): readonly (ts.ImportSpecifier | ts.ExportSpecifier)[] {
  const named = ts.isImportDeclaration(st) ? st.importClause?.namedBindings : exportClauseOf(st);
  if (named === undefined) return [];
  return ts.isNamedImports(named) || ts.isNamedExports(named) ? named.elements : [];
}

const exportClauseOf = (st: ts.Statement) => (ts.isExportDeclaration(st) ? st.exportClause : undefined);

function relativeTarget(st: ts.Statement, path: string): string | null {
  const specifier = ts.isImportDeclaration(st) || ts.isExportDeclaration(st) ? st.moduleSpecifier : undefined;
  if (specifier === undefined || !ts.isStringLiteral(specifier) || !specifier.text.startsWith(".")) return null;
  return normalize(join(dirname(path), specifier.text));
}

/**
 * Where `from` is declared, or null when the chain leaves the modules given or comes back on itself.
 * @param modules the modules, by path
 * @param from the name, and the module it is used in or imported from
 * @param seen the homes already visited
 */
export function homeOf(modules: ReadonlyMap<string, Linked>, from: Home, seen: ReadonlySet<string> = new Set()): Home | null {
  const key = `${from.file}::${from.name}`;
  const mod = modules.get(from.file);
  if (mod === undefined || seen.has(key)) return null;
  if (mod.declares(from.name)) return from;
  const link = mod.links.get(from.name);
  const next = link === undefined ? mod.stars.map((file) => ({ file, name: from.name })) : [link];
  return next.map((home) => homeOf(modules, home, new Set([...seen, key]))).find((home) => home !== null) ?? null;
}
