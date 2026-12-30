import type { Stance } from "../prompt-session/stance-declaration.types.ts";

/** What the command's arguments parse into: the stance, the seat and its text. */
export type CommandOrder = { stance: Stance; label: string; text: string; };

/** The stance and the operands the command's arguments parse into. */
export type ParsedArguments = { stance: Stance; rest: string[] };
