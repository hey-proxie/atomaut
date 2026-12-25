import type { Builder } from "./built-paths.types.ts";
import type { ChangedDeclarations } from "./changed-declarations.types.ts";
import type { ImporterMap, Origin, SourceText, Unit } from "./index.types.ts";

/** The text each changed file had at the base: null for a file that did not exist. A path that is absent has no old text to compare with. */
export type OldTexts = ReadonlyMap<string, string | null>;

/** A name a file exports, and a file that may take it. */
export interface Export { path: string; target: string; name: string }

/** `builders` are the units that run a file no import leads to (`built-paths.ts`). */
export interface Graph { root: string; sources: readonly SourceText[]; importers: ImporterMap; builders: ReadonlyMap<string, readonly Builder[]>; seeds: ReadonlyMap<string, ChangedDeclarations> }

/** A step the walk runs once: it queues a reach. */
export type WalkStep = () => void;

/** Whether a unit of `path` uses the file `target` whole, given how its literals resolve to it. */
export type UnitUse = (unit: Unit, isLiteralOfTarget: (literal: string) => boolean, path: string) => boolean;

/** A name a reach passes on, and the reach that started it. */
export interface NameOrigin { name: string; origin: Origin }

/** Where a reach through the units that use a file started, and which units use it. */
export interface LiteralReach { origin: Origin; usesUnit: UnitUse }
