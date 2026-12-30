import type { existsSync, readdirSync, readFileSync } from "node:fs";

import type { InstalledCopyState } from "../host-drift-findings-and-notes/index.types.ts";
import type { ShippedDependencies } from "../shipped-unit-texts-and-declarations.ts";
import type { ModuleOwner } from "./command-modules.types.ts";

/** How a missing program is described for one state of the installed copy: the program's path, and the working directory it resolves against. */
export type MissingProgramDetail = (path: string, directory: string) => string;

/** The seams of the check over every installed unit: the shipped and installed directories, the directory lister and the reader, and the home directory. */
export type MissingProgramUnitsSeams = ShippedDependencies & { shippedDir?: string; installedDir?: string; readDir?: typeof readdirSync; read?: typeof readFileSync; exists?: typeof existsSync; home?: string; };

/** The seams of the check over one unit: how its installed copy compares with the repository's, the reader, the existence check and the home directory. */
export type MissingForUnitSeams = { installedCopy: InstalledCopyState; read?: typeof readFileSync; exists?: typeof existsSync; home?: string; };

/** The seams a unit's programs are read with: the file reader and the home directory. */
export type ProgramSeams = { read: typeof readFileSync; home: string; };

/** One program a unit starts that is not there: the unit, the path the installed text names, the working directory it resolves against, and how its installed copy compares. */
export type MissingProgramFact = { unit: string; path: string; dir: string; installedCopy: InstalledCopyState; };

/** Where a unit's started modules are looked for: the directory it runs in, how its installed copy compares, the existence check and the home directory. */
export type IdleProgramSite = { directory: string; installedCopy: InstalledCopyState; exists: typeof existsSync; home: string; };

/** One command's module that a unit starts: the unit, the path it names, how its installed copy compares, and the command the module belongs to. */
export type IdleProgramFact = { unit: string; path: string; installedCopy: InstalledCopyState; owner: ModuleOwner; };
