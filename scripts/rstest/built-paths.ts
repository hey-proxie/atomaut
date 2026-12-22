/**
 * Who runs a file that no import and no relative string leads to (HEY-298):
 *
 * - by a path assembled from parts (`join(ROOT, "src", "bin.ts")`);
 * - by a command of this checkout's entry: in a file that names `src/bin.ts`, a unit that spawns (any unit of a test) and names `ticket:serve` runs the module `src/commands.ts` gives that name.
 *   A file that only writes the command down, into a service unit say, runs nothing.
 *
 * @module
 */
import { posix } from "node:path";
import type { FileUnits, Unit } from "./declaration-units.ts";
import type { ImporterMap, SourceText } from "./import-graph.ts";

const ENTRY = "src/bin.ts";
const COMMAND_TABLE = "src/commands.ts";
const COMMAND = /"([\w:.-]+)":\s*"([\w./-]+\.ts)"/g;
const SPAWNS = /^(spawn|exec|execFile|fork)(Sync|Async)?$/;
const TEST_FILE = /\.test\.(ts|mjs)$/;
const MAY_BUILD = /\b(join|resolve|toolFile)\(/;

/** A unit that runs a file, and whether it may read the file's text too: one that names a command of the entry only runs it. */
export interface Builder { path: string; unit: Unit; reads: boolean }

interface Index { present: ReadonlySet<string>; commands: ReadonlyMap<string, string>; users: Map<string, Builder[]> }

/** Each path of `sources` mapped to the units that run it so; `unitsOf` reads a file's units. */
export function builtUsers(sources: readonly SourceText[], unitsOf: (source: SourceText) => FileUnits): Map<string, Builder[]> {
  const index: Index = { present: new Set(sources.map((source) => source.path)), commands: commandsOf(sources), users: new Map() };
  for (const source of sources.filter((each) => MAY_BUILD.test(each.text) || each.text.includes("bin.ts"))) {
    noteFile(index, source.path, unitsOf(source).units);
  }
  return index.users;
}

/** The module each command of the table among `sources` runs. */
function commandsOf(sources: readonly SourceText[]): Map<string, string> {
  const table = sources.find((source) => source.path === COMMAND_TABLE)?.text ?? "";
  return new Map([...table.matchAll(COMMAND)].map(([, name, module]) => [name, posix.join(posix.dirname(COMMAND_TABLE), module)]));
}

const runsCommands = (path: string, { refs }: Unit): boolean => TEST_FILE.test(path) || [...refs].some((name) => SPAWNS.test(name));

/** Add the `units` of the file at `path` to the `index` under each file they run. */
function noteFile(index: Index, path: string, units: readonly Unit[]): void {
  const starts = units.some((unit) => pathsOf(path, unit).includes(ENTRY));
  for (const unit of units) noteUnit(index, { path, unit, startsEntry: starts });
}

/** Add the `unit` of the file at `path` to the `index`, by the paths it spells and, when the file `startsEntry`, by the commands it runs. */
function noteUnit(index: Index, { path, unit, startsEntry }: { path: string; unit: Unit; startsEntry: boolean }): void {
  const commanded = startsEntry && runsCommands(path, unit) ? unit.words.flatMap((word) => index.commands.get(word) ?? []) : [];
  noteUses(index, { path, unit, reads: true }, pathsOf(path, unit));
  noteUses(index, { path, unit, reads: false }, commanded);
}

/** The repository paths a unit of the file at `path` may mean: those its `built` calls assemble, from the root or from its own folder, and its relative `paths`. */
function pathsOf(path: string, { built, paths }: Unit): string[] {
  const from = posix.dirname(path);
  return [...built, ...[...built, ...paths].map((each) => posix.join(from, each))];
}

/** Add `builder` to the index's `users` under each of the `targets` that is `present`. */
function noteUses({ present, users }: Index, builder: Builder, targets: readonly string[]): void {
  for (const target of new Set(targets.filter((each) => present.has(each)))) users.set(target, [...(users.get(target) ?? []), builder]);
}

/** `importers` with an edge from each file `users` says runs one, for what follows whole files: it reads no unit. */
export function withBuiltImporters(importers: ImporterMap, users: ReadonlyMap<string, readonly Builder[]>): ImporterMap {
  const all = new Map(importers);
  for (const [target, builders] of users) all.set(target, [...new Set([...(all.get(target) ?? []), ...builders.map((builder) => builder.path)])]);
  return all;
}
