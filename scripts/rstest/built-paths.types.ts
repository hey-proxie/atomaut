import type { FileUnits, Unit } from "./declaration-units.ts";
import type { SourceText } from "./import-graph.ts";

/** A unit that runs a file, and whether it may read the file's text too: one that names a command of the entry only runs it. */
export interface Builder {
  path: string;
  unit: Unit;
  reads: boolean;
}

/** The lookups `builtUsers` builds from the sources: the paths present, the module each command runs, and the units that run each path. */
export interface Index {
  present: ReadonlySet<string>;
  commands: ReadonlyMap<string, string>;
  users: Map<string, Builder[]>;
}

/** Reads the units of one source file. */
export type UnitsOf = (source: SourceText) => FileUnits;

/** One unit of a file, with the path of the file it is in, and whether the file starts the entry, which decides the commands it runs. */
export interface UnitUse {
  path: string;
  unit: Unit;
  startsEntry: boolean;
}
