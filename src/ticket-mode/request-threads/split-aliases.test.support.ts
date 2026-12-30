/** Test support: a module split into `x.ts` and the modules of its own folder `x/` shares the names it gave synchronous functions, so a call does not leave the count by moving from the file that has the default. */
import { dirname } from "node:path";

import type { ModuleAliases, SharedAliases } from "./synchronous-calls.types.ts";

/**
 * What names the parts of a module's split give synchronous functions.
 * @param aliases the names each module gives them
 */
export function sharedAliases(aliases: ModuleAliases): SharedAliases {
  const bySplit = new Map<string, Set<string>>();
  for (const [file, names] of aliases) {
    for (const whole of splitsOf(file, aliases)) bySplit.set(whole, (bySplit.get(whole) ?? new Set()).union(names));
  }
  return (file) => new Set(splitsOf(file, aliases).flatMap((whole) => [...(bySplit.get(whole) ?? [])]));
}

/** The split modules `file` is a part of: itself, and each module of `aliases` that stands beside a folder `file` is in and has its name. */
function splitsOf(file: string, aliases: ModuleAliases): string[] {
  const folders = dirname(file).split("/").map((_, at, names) => `${names.slice(0, at + 1).join("/")}.ts`);
  return [file, ...folders.filter((whole) => aliases.has(whole))];
}
