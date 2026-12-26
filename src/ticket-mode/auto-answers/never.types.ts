import type { Source } from "../decisions/auto-answer.types.ts";

/** What a question is read against: the ticket's description, as it is now, and the sources the answerer reads. */
export type ReadAgainst = Readonly<{ ticket: string; sources: readonly Source[] }>;

/** A question as the never list reads it: its words, the escalation item it names, and what it is read against. */
export type Question = ReadAgainst & Readonly<{ question: string; escalation?: string }>;

/** What a barred text is called in the reason, and what it is read against. */
export type Barring = Readonly<{ what: string; against: ReadAgainst }>;
