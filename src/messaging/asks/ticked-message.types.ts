import type { Message } from "./ask-fold.types.ts";

/** A resolved ask: its key and how it was resolved. */
export type ResolvedCall = { key: string; outcome: string; };

/** The messages of a resolved ask, how each reads once ticked, and the line to write on failure. */
export type TickEdits = { messages: Message[]; shown: (message: Message) => string; record: Record<string, unknown> };

/** The outcome, first line and length limit of a ticked ask message. */
export type TickedTextOptions = { outcome: string; firstLine: string; maxText: number; };
