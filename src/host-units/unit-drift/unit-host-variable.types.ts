import type { readdirSync, readFileSync } from "node:fs";

import type { ShippedDependencies } from "../shipped-unit-texts-and-declarations.ts";

/** The seams the host variable check reads the units with: the shipped and installed directories and the reads. */
export type HostVariableSeams = ShippedDependencies & { installedDir?: string; };

/** What one unit is checked with: its file name, its text, the text of each drop-in it runs with, and the directories that count as the tool. */
export type UnitHostVariableCheck = { unit: string; text: string; dropIns: string[]; tools: string[]; };

/** The reader of a unit's drop-ins: the lister of their directory, and the reader of each. */
export type DropInSeams = { readDir: typeof readdirSync; read: typeof readFileSync; };

/** An installed unit's name with the text it was read as. */
export type NamedUnitText = { name: string; text: string };
