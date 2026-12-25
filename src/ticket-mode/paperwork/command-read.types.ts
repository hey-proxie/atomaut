import type { PaperworkRead } from "./read.types.ts";

/** The answer of the paperwork command. */
export type PaperworkAnswer = PaperworkRead | Readonly<{ unread: string }>;

/** Reads the paperwork of a URL for a ticket. */
export type PaperworkReader = (url: string, ticket: string | null) => Promise<PaperworkAnswer>;

/** The stderr field of an error a command threw. */
export type ErrorStderr = { stderr?: unknown };
