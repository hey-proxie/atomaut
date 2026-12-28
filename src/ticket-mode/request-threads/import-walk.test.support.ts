/** Test support: the modules a thread loads, followed from its entry modules over their relative imports. */
import { posix } from "node:path";

import { present } from "../../lib/present.ts";
import type { Walking, WalkOptions, WalkResult } from "./import-walk.types.ts";

const IMPORT = /^\s*(?:import|export)\s+(?!type\b)([^'"]*?)from\s+["'](\.[^"']+\.ts)["']/gms;
const SIDE_EFFECT = /^\s*import\s+["'](\.[^"']+\.ts)["']/gm;
const DYNAMIC = /import\(\s*["'](\.[^"']+\.ts)["']\s*\)/g;

/**
 * Every module reached from `seeds`, and the edges cut on the way. The walk sees only imports whose path is written out, type-only ones left out.
 * @param seeds the modules the walk starts from, as paths from the root
 * @param options how a module is read, and the edges the walk does not follow
 */
export function walkImports(seeds: readonly string[], options: WalkOptions): WalkResult {
  const reached = new Set<string>();
  const cut = new Set<string>();
  const waiting = [...seeds];
  while (waiting.length > 0) visitNextModule({ waiting, reached, cut }, options);
  return { reached, cut };
}

function visitNextModule({ waiting, reached, cut }: Walking, { read, cuts = {} }: WalkOptions): void {
  const file = present(waiting.pop(), "the file taken off the waiting list");
  if (reached.has(file)) return;
  const text = read(file);
  if (text === null) return;
  reached.add(file);
  for (const next of importsOf(file, text)) {
    const edge = `${file} -> ${next}`;
    if (Object.hasOwn(cuts, edge)) cut.add(edge);
    else waiting.push(next);
  }
}

/** The modules `file`, whose text is `text`, loads at run time, as paths from the root. */
function importsOf(file: string, text: string): string[] {
  const specifiers = [...text.matchAll(IMPORT).filter((match) => !isTypeOnlyClause(match[1])).map((match) => match[2]),
    ...text.matchAll(SIDE_EFFECT).map((match) => match[1]), ...text.matchAll(DYNAMIC).map((match) => match[1])];
  return [...new Set(specifiers.map((specifier) => posix.join(posix.dirname(file), specifier)))];
}

/**
 * Whether an import clause names only types: `{ type A, type B }`.
 * @param clause the import's names as written, between its braces
 */
function isTypeOnlyClause(clause: string): boolean {
  const names = /^\{([^}]*)\}\s*$/.exec(clause.trim());
  return names !== null && names[1].split(",").map((name) => name.trim()).filter(Boolean).every((name) => name.startsWith("type "));
}
