import type { ClosesReference } from "../../acceptance-commands/command-classes-and-declarations.ts";
import type { CodeRepository } from "../../project/project-config.types.ts";
import type { CommandRead } from "../index.types.ts";

/** The bare-Closes check's seams: the caller's arguments, the rows the body closes, and the readers the repository's name asks. */
export type BareClosesDependencies = { rest: string[]; references: ClosesReference[]; git: CommandRead; code?: readonly CodeRepository[]; };

/** The seams of the flag hint: the checkout's git reader and the project's code repositories. */
export type FlagHintReads = { git: CommandRead; code?: readonly CodeRepository[]; };

/** The bare-Closes check's verdict: its refusal and no note, or null when the rows name no bare reference. */
export type BareClosesRefusal = { refusal: string; note: null; } | null;
