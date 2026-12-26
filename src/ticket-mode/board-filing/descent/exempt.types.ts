import type { Text } from "./subject.types.ts";

/** A finding's words, with the escalation item it names, if it names one. */
export type EscalatableText = Text & Readonly<{ escalation: string | null }>;
