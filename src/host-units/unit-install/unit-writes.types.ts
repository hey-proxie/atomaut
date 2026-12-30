import type { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

import type { ShippedDependencies, UnitsDeclaration } from "../shipped-unit-texts-and-declarations.ts";
import type { UnitWrites } from "./unit-install-types.types.ts";

/** The reads and writes an install makes, as `keepDependencies` passes them on. */
export type KeepDependencyInput = { read?: typeof readFileSync; readDir?: typeof readdirSync; write?: typeof writeFileSync };

/** Writes one line of an install's output. */
export type LineWriter = (line: string) => void;

/** The result of writing every shipped unit: the unit names, and what was written. */
export type WriteAllResult = { units: string[]; writes: UnitWrites };

/** The options of an unclassified-entry check: the shipped units, and the project's declared units, for tests. */
export type UnclassifiedDependencies = ShippedDependencies & { units?: UnitsDeclaration; };

/** The options of installing the tmpfiles rules: the shipped folder, the rules' folder, the writers, and whether to write only changed rules. */
export type TmpfilesDependencies = ShippedDependencies & { tmpfilesDir?: string; write?: typeof writeFileSync; mkdir?: typeof mkdirSync; out?: LineWriter; onlyChanged?: boolean; };

/** The options of writing the units: the installed folder, the writers, and whether to write only changed units. */
export type UnitWritesDependencies = ShippedDependencies & { installedDir?: string; write?: typeof writeFileSync; out?: LineWriter; onlyChanged?: boolean; };

/** One unit that is placed on the host: its name, where it goes, what it held before, and the text it gets. */
export type PlacedUnit = { unit: string; path: string; previous: string | null; text: string; };

/** The options of placing a unit: the writer, and the output it says its lines on. */
export type PlaceUnitDependencies = ShippedDependencies & { write?: typeof writeFileSync; out?: LineWriter; };

/** The options of `writeAllShippedUnits`: whether it writes only the units that differ. */
export type WriteAllOptions = { onlyChanged: boolean };
