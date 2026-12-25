import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const TEST_SUPPORT_NAME = /(?:-(?:fixture|fake|fixtures)|\/fixture|\.test\.support)(?:\.types)?\.ts$/;
const RELATIVE_IMPORT = /(?:from|import)\s*\(?\s*"(\.[^"]+)"/g;

/**
 * The files a scan of the product reads: `files` without the fixtures and fakes that only tests load. A fixture a product file imports,
 * directly or through another fixture, is product and stays in.
 * @param files absolute paths of source files, the test files already left out
 */
export function withoutTestSupport(files: readonly string[]): string[] {
  const support = new Set(files.filter((path) => TEST_SUPPORT_NAME.test(path)));
  const reached = new Set(files.filter((path) => !support.has(path)));
  for (const path of reached) {
    importsOf(path).filter((imported) => support.has(imported)).forEach((imported) => reached.add(imported));
  }
  return [...reached];
}

/** The paths the file at `path` imports by a relative specifier, statically or not. */
function importsOf(path: string): string[] {
  return [...readFileSync(path, "utf8").matchAll(RELATIVE_IMPORT)].map(([, specifier]) => join(dirname(path), specifier));
}
