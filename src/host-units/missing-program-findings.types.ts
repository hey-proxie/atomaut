import type { ShippedDependencies } from "./shipped-unit-texts-and-declarations.ts";
import type { InstalledCopyState } from "./host-drift-findings-and-notes.ts";
import type { existsSync, readdirSync, readFileSync } from "node:fs";

/** How a missing program is described for one state of the installed copy: the program's path, and the working directory it resolves against. */
export type MissingProgramDetail = (path: string, directory: string) => string;

/** The seams of the check over every installed unit: the shipped and installed directories, the directory lister and the reader, and the home directory. */
export type MissingProgramUnitsSeams = ShippedDependencies & { shippedDir?: string; installedDir?: string; readDir?: typeof readdirSync; read?: typeof readFileSync; exists?: typeof existsSync; home?: string; };

/** The seams of the check over one unit: how its installed copy compares with the repository's, the reader, the existence check and the home directory. */
export type MissingForUnitSeams = { installedCopy: InstalledCopyState; read?: typeof readFileSync; exists?: typeof existsSync; home?: string; };

/** The seams a unit's programs are read and checked with: the package scripts reader, the existence check, and the home directory. */
export type ProgramSeams = { read: typeof readFileSync; exists: typeof existsSync; home: string; };

/** One program a unit starts that is not there: the unit, the path the installed text names, the working directory it resolves against, and how its installed copy compares. */
export type MissingProgramFact = { unit: string; path: string; dir: string; installedCopy: InstalledCopyState; };
