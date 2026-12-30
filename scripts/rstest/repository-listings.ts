/**
 * Whether a test file lists a directory of the repository, or only one it made: the path half of `select-tests.ts`'s tree-reader rule (HEY-54).
 *
 * MOST TESTS THAT CALL `readdirSync` LIST A TEMPORARY OR HOME DIRECTORY THEY MADE, AND NO SOURCE CHANGE CAN CHANGE WHAT THEY READ. So each listed path is followed back to where it
 * starts, through the file's own bindings, with TypeScript resolving each name so that a walker's `dir` parameter is not taken for a `const dir` elsewhere in the file.
 * The tracing, and what it counts as the repository's, is `repository-listings/path-tracer.ts`.
 *
 * @module
 */
import ts from "typescript";

import { readOrNull } from "../../src/lib/unreadable.ts";
import type { Importing, Module, Place, SourceAt, SourceText } from "./index.types.ts";
import { PathPlaces } from "./path-places.ts";
import { importingFrom, moduleOf } from "./repository-listings/parsed-source.ts";
import { isOrMayBeRepository } from "./repository-listings/path-tracer.ts";
import { calleeName, childrenOf } from "./repository-listings/syntax.ts";

const LISTERS: ReadonlySet<string> = new Set(["readdirSync", "readdir", "opendirSync", "globSync"]);

/** The repository directories the test file `source` lists: none, some, or the whole tree when a listed path cannot be read. `sourceAt` reads the files it imports from. */
export function listedPlaces(source: SourceText, sourceAt: SourceAt): Place[] | "tree" {
  if ([...LISTERS].every((lister) => !source.text.includes(lister))) return [];
  const module = moduleOf(source);
  const importing = importingFrom(sourceAt);
  const listings = listingCalls(module.file).map((call) => placesListed(call, module, importing));
  return listings.every((listed) => listed !== null) ? listings.flat() : "tree";
}

/** What the listing `call` of `module` reads of the repository, following `importing`; null when that cannot be said. */
function placesListed(call: ts.CallExpression, module: Module, importing: Importing): Place[] | null {
  const canBeRepository = (path: ts.Expression, of: Module): boolean => isOrMayBeRepository(path, of, importing);
  const [path] = call.arguments;
  if (!canBeRepository(path, module)) return [];
  const listed = calleeName(call) === "globSync" ? null : readOrNull(new PathPlaces(importing, canBeRepository).placesOf(path, module));
  return listed !== null && isDescending(call) ? listed.map((place) => ({ ...place, open: true })) : listed;
}

/** Whether the options of a listing `call` ask for more than the direct children: anything but a literal that does not say `recursive`. */
function isDescending(call: ts.CallExpression): boolean {
  const options = call.arguments[1];
  if (options === undefined || ts.isStringLiteralLike(options)) return false;
  return !ts.isObjectLiteralExpression(options) || options.properties.some(hasRecursiveAsk);
}

/** A `property` that asks to descend, or that may: a spread. */
function hasRecursiveAsk(property: ts.ObjectLiteralElementLike): boolean {
  if (ts.isSpreadAssignment(property)) return true;
  if (property.name.getText() !== "recursive") return false;
  return !ts.isPropertyAssignment(property) || property.initializer.kind !== ts.SyntaxKind.FalseKeyword;
}

/** Every call to a directory lister with a path at or under `node`, `readdirSync(x)` and `fs.readdirSync(x)` alike. */
function listingCalls(node: ts.Node): ts.CallExpression[] {
  const own = ts.isCallExpression(node) && LISTERS.has(calleeName(node) ?? "") && node.arguments.length > 0 ? [node] : [];
  return [...own, ...childrenOf(node).flatMap(listingCalls)];
}
