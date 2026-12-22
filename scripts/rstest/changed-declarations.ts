/**
 * Which top-level declarations of one file differ between its old text and its new one, comments and types aside (HEY-298).
 *
 * BOTH TEXTS ARE COMPILED TO JAVASCRIPT FIRST, so a comment or a type cannot differ, and each declaration is compared token by token, so layout cannot either.
 *
 * @module
 */
import ts from "typescript";
import { isJsxFile } from "../../src/lib/blank-comments.ts";
import { type FileUnits, MAIN_GUARD, readUnits, type Unit } from "./declaration-units.ts";

export interface ChangedDeclarations {
  /** Declarations and imported names whose code or source changed, was added or was removed, and those that lost an export. */
  names: Set<string>;
  /** A statement with no name differs. */
  load: boolean;
  /** Names the removed or changed declarations were exported under before. */
  formerExports: Map<string, string[]>;
}

/**
 * What differs in the file at `path` from `before` to `after`. Null when the graph cannot say more than "the file changed": it does not compile, or what it re-exports with `*` changed.
 */
export function changedDeclarations(path: string, before: string, after: string): ChangedDeclarations | null {
  const old = compiled(path, before);
  const now = compiled(path, after);
  if (old === null || now === null || starsOf(old.units) !== starsOf(now.units)) return null;
  const names = new Set([...differing(old.code, now.code), ...differing(old.links, now.links), ...exportsLost(old.units, now.units)]);
  return { names, load: old.load !== now.load, formerExports: exportsOf(old.units) };
}

interface Compiled { units: FileUnits; code: Map<string, string>; links: Map<string, string>; load: string }

/** The JavaScript of `text`, the file at `path`, read into units; null when it does not compile. */
function compiled(path: string, text: string): Compiled | null {
  const out = ts.transpileModule(text, {
    fileName: isJsxFile(path) ? "unit.tsx" : "unit.ts",
    reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX, removeComments: true },
  });
  if ((out.diagnostics ?? []).length > 0) return null;
  const units = readUnits(path, out.outputText);
  return { units, code: codeByName(units.units), links: linksOf(units), load: loadOf(units.units) };
}

/** The tokens of each named declaration of `units`. */
function codeByName(units: readonly Unit[]): Map<string, string> {
  const code = new Map<string, string>([[MAIN_GUARD, ""]]);
  for (const { name, node } of units) {
    if (name !== null) code.set(name, `${code.get(name) ?? ""}\n${tokensOf(node)}`);
  }
  return code;
}

/** The tokens of the statements of `units` that have no name, in order. The compiler adds `"use strict"` to a file with nothing else in it, which is not one. */
function loadOf(units: readonly Unit[]): string {
  return units.filter(({ name, node }) => name === null && !isDirective(node)).map(({ node }) => tokensOf(node)).join("\n");
}

const isDirective = (node: ts.Node): boolean => ts.isExpressionStatement(node) && ts.isStringLiteral(node.expression);

/** Where each name the `imports` and `reexports` of a file bring in comes from. */
function linksOf({ imports, reexports }: FileUnits): Map<string, string> {
  const links = new Map<string, string>();
  const add = (name: string, link: string): void => void links.set(name, `${links.get(name) ?? ""} ${link}`);
  for (const [local, { from, imported }] of imports) add(local, `import:${from}#${imported}`);
  for (const { from, imported, exported } of reexports.filter((each) => each.imported !== "*")) add(exported, `from:${from}#${imported}`);
  return links;
}

/** Each name of a file to those it is exported under, by `exportedAs` and by what `reexports` only passes on: one that is gone is followed by who took it. */
function exportsOf({ exportedAs, reexports }: FileUnits): Map<string, string[]> {
  const all = new Map(exportedAs);
  for (const { exported } of reexports.filter((each) => each.exported !== "*")) all.set(exported, [...(all.get(exported) ?? []), exported]);
  return all;
}

const starsOf = ({ reexports }: FileUnits): string => reexports.filter((each) => each.imported === "*").map((each) => `${each.from} ${each.exported}`).sort().join("\n");

/** A new export is read by no file that did not change to import it, so only one that is in `before` and gone from `after` counts. */
function exportsLost(before: FileUnits, after: FileUnits): string[] {
  const lost = ([local, exported]: [string, string[]]): boolean => exported.some((name) => !(after.exportedAs.get(local) ?? []).includes(name));
  return [...before.exportedAs].filter(lost).map(([local]) => local);
}

const isExportWord = (node: ts.Node): boolean => node.kind === ts.SyntaxKind.ExportKeyword || node.kind === ts.SyntaxKind.DefaultKeyword;

/** The leaves of `node`. `export` in front of a declaration is read with the exports, not with its code. */
function tokensOf(node: ts.Node): string {
  const children = node.getChildren().flatMap((child) => (child.kind === ts.SyntaxKind.SyntaxList ? child.getChildren() : [child]));
  const kept = children.filter((child) => !isExportWord(child));
  return kept.length === 0 ? node.getText() : kept.map(tokensOf).join("\u0000");
}

/** The names whose value differs between `before` and `after`. */
function differing(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): string[] {
  return [...new Set([...before.keys(), ...after.keys()])].filter((name) => before.get(name) !== after.get(name));
}
