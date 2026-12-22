/**
 * Who runs or reads a file by a path assembled from parts (`join(ROOT, "src", "bin.ts")`): no import or relative string leads there, and a test that starts an entry this way runs all it loads
 * (HEY-298).
 *
 * @module
 */
import { posix } from "node:path";
import type { FileUnits, Unit } from "./declaration-units.ts";
import type { SourceText } from "./import-graph.ts";

const MAY_BUILD = /\b(join|resolve|toolFile)\(/;

export interface Builder { path: string; unit: Unit }

/** Each path of `sources` mapped to the units that assemble it, from the root or from their own folder; `unitsOf` reads a file's units. */
export function builtUsers(sources: readonly SourceText[], unitsOf: (source: SourceText) => FileUnits): Map<string, Builder[]> {
  const present = new Set(sources.map((source) => source.path));
  const users = new Map<string, Builder[]>();
  for (const source of sources.filter((each) => MAY_BUILD.test(each.text))) {
    for (const unit of unitsOf(source).units) noteBuilt(users, { path: source.path, unit }, present);
  }
  return users;
}

/** Add `builder` to `users` under each of the `present` files it assembles a path to. */
function noteBuilt(users: Map<string, Builder[]>, builder: Builder, present: ReadonlySet<string>): void {
  const targets = builder.unit.built.flatMap((built) => [built, posix.join(posix.dirname(builder.path), built)]);
  for (const target of new Set(targets.filter((each) => present.has(each)))) users.set(target, [...(users.get(target) ?? []), builder]);
}
