/**
 * Which files a change reaches when it is followed declaration by declaration rather than file by file (HEY-298).
 *
 * A CHANGED DECLARATION REACHES EVERY UNIT THAT REFERS TO IT, in its own file or through an import or a re-export, at any depth. A file is reached when any of its units is.
 * A changed or reached statement with no name is the file's LOAD EFFECT, and reaches every file that loads it, at any depth.
 *
 * WHERE A UNIT USES A FILE WHOLE (`import * as`, `import()`, a relative path in a string, or a way `built-paths.ts` finds), anything reached in that file reaches the unit.
 *
 * A FILE COUNTS AS CHANGED WHOLE, AND IS NOT THIS MODULE'S TO FOLLOW, when there is no old text, the file is gone or does not compile, or an `export *` of it changed: `seedsOf` answers null
 * for it, and `select-tests.ts` follows the file-level graph.
 *
 * @module
 */
import { dirname, join } from "node:path";
import type { Builder } from "./built-paths.types.ts";
import { changedDeclarations } from "./changed-declarations.ts";
import type { ChangedDeclarations } from "./changed-declarations.types.ts";
import { type Binding, type FileUnits, MAIN_GUARD, readUnits, type Reexport, type Unit } from "./declaration-units.ts";
import { type ImporterMap, resolveSpecifier, type SourceText, sourcesNaming } from "./import-graph.ts";

/** The text each changed file had at the base: null for a file that did not exist. A path that is absent has no old text to compare with. */
export type OldTexts = ReadonlyMap<string, string | null>;

/** The checkout to follow declarations in. `newTexts` stands in for what the checkout holds, to replay a change that is not the newest. */
export interface Declarations { root: string; oldTexts: OldTexts; newTexts?: OldTexts }

/** The declaration a reach started from. */
export interface Origin { changed: string; name: string }

/** A name a file exports, and a file that may take it. */
interface Export { path: string; target: string; name: string }

/** `builders` are the units that run a file no import leads to (`built-paths.ts`). */
interface Graph { root: string; sources: readonly SourceText[]; importers: ImporterMap; builders: ReadonlyMap<string, readonly Builder[]>; seeds: ReadonlyMap<string, ChangedDeclarations> }

const parsed = new WeakMap<SourceText, FileUnits>();

/** The units of `source`, read once. */
export function unitsOfSource(source: SourceText): FileUnits {
  const known = parsed.get(source) ?? readUnits(source.path, source.raw);
  parsed.set(source, known);
  return known;
}

/** What differs in `path`, whose `source` the checkout holds, from its `oldTexts` to its `newTexts` or the checkout's; null when it must be followed as a whole file. */
export function seedsOf(path: string, source: SourceText | undefined, { oldTexts, newTexts }: Declarations): ChangedDeclarations | null {
  const before = oldTexts.get(path);
  const after = newTexts === undefined ? source?.raw : newTexts.get(path);
  if (source === undefined || before === undefined) return null;
  return typeof after === "string" ? changedDeclarations(path, before ?? "", after) : null;
}

/** Every file the changed declarations of the `seeds` of a `graph` reach, with the declaration that reached it first. */
export function filesReachingDeclarations(graph: Graph): Map<string, Origin> {
  const walk = new Walk(graph);
  for (const [path, changes] of graph.seeds) walk.seed(path, changes);
  walk.run();
  return walk.reached;
}

/** Each place `wanted` stands in `text`. */
function occurrences(text: string, wanted: string): number[] {
  const found: number[] = [];
  for (let at = text.indexOf(wanted); at >= 0; at = text.indexOf(wanted, at + 1)) found.push(at);
  return found;
}

const spans = ([start, end]: [number, number], at: number): boolean => at >= start && at < end;

/** The name a re-export that takes `imported` and gives it as `exported` passes the export `name` on under, or undefined when it does not. */
function passedName({ imported, exported }: Reexport, name: string): string | undefined {
  if (imported === name) return exported;
  if (imported !== "*") return undefined;
  if (exported !== "*") return exported;
  return name === "default" ? undefined : name;
}

const takes = ({ imported }: Binding, name: string): boolean => imported === name || imported === "*";

class Walk {
  readonly reached = new Map<string, Origin>();
  private readonly graph: Graph;
  private readonly sources: ReadonlyMap<string, SourceText>;
  private readonly seen = new Set<string>();
  private readonly queue: Array<() => void> = [];

  constructor(graph: Graph) {
    this.graph = graph;
    this.sources = new Map(graph.sources.map((source) => [source.path, source]));
  }

  seed(path: string, changes: ChangedDeclarations): void {
    const own = this.unitsOf(path);
    if (own === null) return;
    this.followNamers(path);
    for (const name of changes.names) this.seedName(own, { changed: path, name }, changes);
    if (changes.load) this.reachLoad(path, { changed: path, name: "what it does when loaded" });
  }

  run(): void {
    for (const step of this.queue) step();
  }

  /** The changed declaration `origin` names, in the units `own` of its file, and whoever took it under the names `changes` says it had. */
  private seedName(own: FileUnits, origin: Origin, changes: ChangedDeclarations): void {
    const { changed: path, name } = origin;
    for (const unit of own.units.filter((each) => each.name === name)) this.reachUnit(path, unit, origin);
    this.reachLocal(path, name, origin);
    for (const exported of changes.formerExports.get(name) ?? []) this.reachExport(path, exported, origin);
    if (own.reexports.some((each) => each.exported === name)) this.reachExport(path, name, origin);
  }

  private unitsOf(path: string): FileUnits | null {
    const source = this.sources.get(path);
    return source === undefined ? null : unitsOfSource(source);
  }

  /**
   * The units that hold the `changed` file's path, or a relative path to it, in a string. A string that names the file may read its text,
   * so these count whatever changed in it, a comment too.
   */
  private followNamers(changed: string): void {
    const origin = { changed, name: "the path" };
    for (const path of sourcesNaming(this.graph.sources, changed)) this.followPathIn(path, changed, origin);
    this.followLiterals(changed, origin, (unit, resolves) => unit.paths.some(resolves));
    for (const { path, unit } of this.graph.builders.get(changed)?.filter((builder) => builder.reads) ?? []) this.reachUnit(path, unit, origin);
  }

  /** The units of `path` that spell the `changed` file's whole path; the reach started at `origin`. */
  private followPathIn(path: string, changed: string, origin: Origin): void {
    const source = this.sources.get(path) as SourceText;
    const { specifiers } = unitsOfSource(source);
    const inStrings = occurrences(source.text, changed).filter((at) => !specifiers.some((specifier) => spans(specifier, at)));
    for (const at of inStrings) this.reachAt(path, at, origin);
  }

  /** The unit of `path` that holds the character `at`, or the file's load when none does; the reach started at `origin`. */
  private reachAt(path: string, at: number, origin: Origin): void {
    const holding = (this.unitsOf(path)?.units ?? []).filter((unit) => spans([unit.start, unit.end], at));
    if (holding.length === 0) this.reachLoad(path, origin);
    for (const unit of holding) this.reachUnit(path, unit, origin);
  }

  /** The units of the importers of `target` that `uses` says use it, given what resolves to it; the reach started at `origin`. */
  private followLiterals(target: string, origin: Origin, uses: (unit: Unit, resolves: (literal: string) => boolean, path: string) => boolean): void {
    for (const path of this.graph.importers.get(target) ?? []) {
      const resolves = (literal: string): boolean => this.resolvesPath(path, literal, target);
      for (const unit of (this.unitsOf(path)?.units ?? []).filter((each) => uses(each, resolves, path))) this.reachUnit(path, unit, origin);
    }
  }

  private reachUnit(path: string, unit: Unit, origin: Origin): void {
    this.once(`unit ${path} ${unit.start} ${unit.name}`, () => {
      this.note(path, origin);
      if (unit.name === null || this.isForItsEffect(path, unit)) this.reachLoad(path, origin);
      else this.reachLocal(path, unit.name, origin);
      if (unit.name === MAIN_GUARD) this.reachThreadStarters(path, origin);
    });
  }

  /** The thread a module of `path` starts on itself runs its guarded statement, so whatever starts it runs what that reaches from `origin`. */
  private reachThreadStarters(path: string, origin: Origin): void {
    for (const starter of this.unitsOf(path)?.units.filter((each) => each.refs.has("Worker")) ?? []) this.reachUnit(path, starter, origin);
  }

  /** A binding `unit` of `path` that nothing reads, filled by a call, is there for what the call does when the file is loaded. */
  private isForItsEffect(path: string, unit: Unit): boolean {
    const own = this.unitsOf(path);
    const { name } = unit;
    if (own === null || name === null) return false;
    if (!unit.callsAtLoad || own.exportedAs.has(name)) return false;
    return !own.units.some((each) => each !== unit && each.refs.has(name));
  }

  private note(path: string, origin: Origin): void {
    if (!this.reached.has(path)) this.reached.set(path, origin);
    this.once(`whole ${path}`, () => this.followWholeUsers(path, origin));
  }

  /** The units that use `target` whole, by `import()` or a relative path; the reach started at `origin`. */
  private followWholeUsers(target: string, origin: Origin): void {
    this.followLiterals(target, origin, (unit, resolves, path) => unit.dynamic.some((specifier) => this.resolves(path, specifier, target)) || unit.paths.some(resolves));
    for (const { path, unit } of this.graph.builders.get(target) ?? []) this.reachUnit(path, unit, origin);
  }

  /** The name `name` of `path`'s own scope: the units that refer to it, and the names it is exported under, reached from `origin`. */
  private reachLocal(path: string, name: string, origin: Origin): void {
    this.once(`local ${path} ${name}`, () => {
      const own = this.unitsOf(path);
      if (own === null) return;
      this.note(path, origin);
      this.reachReferrers(path, own, { name, origin });
    });
  }

  private reachReferrers(path: string, own: FileUnits, { name, origin }: { name: string; origin: Origin }): void {
    for (const unit of own.units.filter((each) => each.refs.has(name))) this.reachUnit(path, unit, origin);
    for (const exported of own.exportedAs.get(name) ?? []) this.reachExport(path, exported, origin);
  }

  /** The export `name` of `target`: what imports or re-exports it, reached from `origin`. */
  private reachExport(target: string, name: string, origin: Origin): void {
    this.once(`export ${target} ${name}`, () => {
      this.note(target, origin);
      for (const path of this.graph.importers.get(target) ?? []) this.followImportOf({ path, target, name }, origin);
    });
  }

  private followImportOf({ path, target, name }: Export, origin: Origin): void {
    const own = this.unitsOf(path);
    if (own === null) return;
    for (const [local, binding] of own.imports) {
      if (takes(binding, name) && this.resolves(path, binding.from, target)) this.reachLocal(path, local, origin);
    }
    for (const reexport of own.reexports.filter((each) => this.resolves(path, each.from, target))) this.passOn(path, passedName(reexport, name), origin);
  }

  private passOn(path: string, name: string | undefined, origin: Origin): void {
    if (name !== undefined) this.reachExport(path, name, origin);
  }

  /** Every file that loads `path`, at any depth, `path` itself included, reached from `origin`. */
  private reachLoad(path: string, origin: Origin): void {
    this.once(`load ${path}`, () => {
      this.note(path, origin);
      for (const importer of this.graph.importers.get(path) ?? []) this.reachLoad(importer, origin);
    });
  }

  /** Queue `step` unless the node `key` was queued before. */
  private once(key: string, step: () => void): void {
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.queue.push(step);
  }

  private resolves(path: string, specifier: string, target: string): boolean {
    return specifier.startsWith(".") && resolveSpecifier(join(this.graph.root, path), specifier).includes(join(this.graph.root, target));
  }

  private resolvesPath(path: string, literal: string, target: string): boolean {
    return join(dirname(path), literal) === target || this.resolves(path, literal, target);
  }
}
