/**
 * The types of the command's printed output: the arguments of the line a declaration prints.
 */
import type { Declaration } from "./index.types.ts";

/** The parts of the line a written declaration prints: what was declared, what was written, the lines said, and the file written. */
export type DeclaredOutputArguments = { declaration: Declaration; written: Declaration; lines: string[]; path: string; };
