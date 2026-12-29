/** A test file and the files it imports, each parsed as a program of one file, so names resolve within it. */

import { posix } from "node:path";

import ts from "typescript";

import { isJsxFile } from "../../../src/lib/blank-comments.ts";
import type { Importing, Module, SourceAt, SourceText } from "../index.types.ts";
import type { HostSource, ParsedSource } from "../repository-listings.types.ts";

/** How a file imports another, when `sourceAt` holds it. */
export function importingFrom(sourceAt: SourceAt): Importing {
  return (from, specifier) => {
    const imported = specifier.startsWith(".") ? sourceAt(posix.join(posix.dirname(from), specifier)) : undefined;
    return imported === undefined ? undefined : moduleOf(imported);
  };
}

const modules = new WeakMap<SourceText, Module>();

export function moduleOf(source: SourceText): Module {
  const known = modules.get(source) ?? { path: source.path, ...parse(source) };
  modules.set(source, known);
  return known;
}

/**
 * A one-file program of `raw`: names resolve within the file, and no library or import is read. TypeScript decides by the file name's extension whether `<x>` opens an element or asserts a type,
 * so the name it is given follows `path`'s (HEY-128).
 */
function parse({ path, raw }: SourceText): ParsedSource {
  const name = isJsxFile(path) ? "/listing.tsx" : "/listing.ts";
  const file = ts.createSourceFile(name, raw, ts.ScriptTarget.Latest, true);
  const checker = ts.createProgram({ rootNames: [name], options: { noLib: true, noResolve: true }, host: hostOf({ name, text: raw, file }) }).getTypeChecker();
  return { file, checker };
}

/** A compiler host that holds the one `file`, read from `text` under `name`, and nothing else. */
function hostOf({ name, text, file }: HostSource): ts.CompilerHost {
  return {
    getSourceFile: (asked) => (asked === name ? file : undefined),
    getDefaultLibFileName: () => "lib.d.ts",
    writeFile: () => {},
    getCurrentDirectory: () => "/",
    getCanonicalFileName: (path) => path,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    fileExists: (asked) => asked === name, readFile: (asked) => (asked === name ? text : undefined),
  };
}
