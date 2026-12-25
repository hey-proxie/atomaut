import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const TEST_SUPPORT_NAME = /(?:-(?:fixture|fake|fixtures)|\/fixture|\.test\.support)(?:\.types)?\.ts$/;
const RELATIVE_IMPORT = /(?:from|import)\s*\(?\s*"(\.[^"]+)"/g;
const TYPE_ONLY_IMPORT = /^(?:import|export) type [^;"]*from "[^"]+";$/gm;

/**
 * The files a scan of the product reads: `files` without the fixtures and fakes that only tests load. A fixture a product file imports,
 * directly or through another fixture, is product and stays in.
 * @param files absolute paths of source files, the test files already left out
 */
export function withoutTestSupport(files: readonly string[]): string[] {
  const support = new Set(files.filter((path) => TEST_SUPPORT_NAME.test(path)));
  const reached = new Set(files.filter((path) => !support.has(path)));
  let frontier = [...reached];
  while (frontier.length > 0) frontier = nextFrontier(frontier, support, reached);
  return [...reached];
}

/** The support files the `frontier` imports that are not in `reached` yet, given the `support` set: they join `reached`, and they are the next frontier. */
function nextFrontier(frontier: string[], support: Set<string>, reached: Set<string>): string[] {
  const found = frontier.flatMap((path) => importsOf(path)).filter((imported) => support.has(imported) && !reached.has(imported));
  for (const imported of found) reached.add(imported);
  return [...new Set(found)];
}

/** The paths the file at `path` loads by a relative specifier, statically or not. An import of types alone loads nothing, so it is not one. */
function importsOf(path: string): string[] {
  return readFileSync(path, "utf8").replaceAll(TYPE_ONLY_IMPORT, "").matchAll(RELATIVE_IMPORT).map(([, specifier]) => join(dirname(path), specifier)).toArray();
}
