import type { existsSync } from "node:fs";

/** Reads the text of a file at a path. */
export type ReadText = (path: string) => string;

/** The file-system seams the owner stamp is read through. */
export type OwnerReadDependencies = { exists?: typeof existsSync; read?: ReadText; };
