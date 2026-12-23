// @ts-check
/**
 * Follows only the tool's own bare specifiers (`atomaut/...`), and no other installed package: following every package would scan third-party code
 * for `gh` and `git log` and charge the project for what a dependency does. This module adds that one edge kind to `local-import-closure.ts`, a pinned
 * copy of the project's, which is not changed.
 */
import { readFileSync, statSync } from "node:fs";
import { dirname, join, parse, resolve } from "node:path";
import { blankComments } from "./blank-comments.ts";

const TOOL_PACKAGE = "atomaut";
const TOOL_IMPORT = new RegExp(String.raw`import\s+(?:([^;]*?)\s+from\s+)?['"](${TOOL_PACKAGE}/[^'"]+)['"]`
  + String.raw`|(?:from|import)\s*\(\s*['"](${TOOL_PACKAGE}/[^'"]+)['"]`, "g");

/**
 * Every `agent-org/...` import `file` makes that resolves to an installed file, with the local names it binds (empty for a side-effect or dynamic
 * import, exactly as `importedNamesFor` answers for a relative one). An import no installed copy holds is absent from the result: with the package
 * not installed there is no tool code to run, so the test could not reach a reader through it either.
 * @param file the test file whose imports are read
 */
export function toolImports(file: string): { target: string; names: string[]; }[] {
  const src = blankComments(readFileSync(file, "utf8"));
  const out = ([]);
  for (const match of src.matchAll(TOOL_IMPORT)) {
    const target = installedFile(dirname(file), match[2] ?? match[3]);
    if (target !== null) out.push({ target, names: match[1] ? boundNames(match[1]) : [] });
  }
  return out;
}

/**
 * The names an import clause binds: `{ a, b as c }`, a default, or `* as ns`. Same reading as `importedNamesFor`'s, for the one specifier shape
 * it does not handle.
 * @param clause the text between `import` and `from`, such as `{ a, b as c }`
 */
function boundNames(clause: string): string[] {
  const names = ([]);
  const braces = /\{([^}]*)\}/.exec(clause);
  for (const part of (braces ? braces[1].split(",") : [])) {
    const trimmed = part.trim();
    if (trimmed) names.push(/\bas\s+(\S+)/.exec(trimmed)?.[1] ?? trimmed.split(/\s+/)[0]);
  }
  const outside = clause.split("{")[0].replace(/,\s*$/, "").trim();
  if (outside) names.push(/^\*\s+as\s+(\S+)/.exec(outside)?.[1] ?? outside);
  return names;
}

/**
 * The file `specifier` (`agent-org/src/x.mjs`) names under the nearest `node_modules` above `from`, or `null` when no installed copy holds it.
 * Walks up the way node does, so a worktree with its own `node_modules` and a project with a hoisted one both resolve. `from` is made absolute first,
 * because `dirname` of a relative path stays at `.` and the walk would never end.
 * @param from directory of the importing file
 * @param specifier the package path to find, such as `atomaut/src/x.mjs`
 */
function installedFile(from: string, specifier: string): string | null {
  const candidateIn = (dir: string) => join(dir, "node_modules", specifier);
  let dir = resolve(from);
  for (; !statSync(candidateIn(dir), { throwIfNoEntry: false })?.isFile(); dir = dirname(dir)) {
    if (dir === parse(dir).root) return null;
  }
  return candidateIn(dir);
}
