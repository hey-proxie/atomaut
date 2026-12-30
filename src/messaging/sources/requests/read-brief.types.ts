import type { ChairmanOption } from "./options-block.types.ts";
import type { Walk } from "./steps.types.ts";

/** A brief that is refused, with the words that say why. */
export type BriefRefusal = { refusal: string; };

/** The parts of a brief that were read, when it is not refused. */
export type BriefContents = { options: ChairmanOption[]; problem: string | null; walk: Walk | null; lines: string[]; };

/** A brief's reading: either refused, or read into its parts. */
export type BriefReading = BriefRefusal | BriefContents;

/** The procedure check of a brief: its walk, its buttons, and the problem with its steps, if any. */
export type ProcedureCheck = { walk: Walk | null; options: ChairmanOption[]; stepsProblem: string | null; };
