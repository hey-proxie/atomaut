import type { readdirSync, readFileSync } from "node:fs";

import type { ShippedDependencies } from "../shipped-unit-texts-and-declarations.ts";

/** The options of `compileCacheDrift`: the shipped units, and the readers of their directories and texts, for tests. */
export type CompileCacheDriftDependencies = ShippedDependencies & { shippedDir?: string; readDir?: typeof readdirSync; read?: typeof readFileSync; };

/** The options of `compileCacheNotes`: the file to read, the home it is judged against, and the reader, for tests. */
export type CompileCacheNotesDependencies = { zshenvPath?: string; home?: string; read?: typeof readFileSync; };

/** The text of `~/.zshenv`, or the reason it could not be read. */
export type ZshenvReading = { text: string } | { unreadable: string };
