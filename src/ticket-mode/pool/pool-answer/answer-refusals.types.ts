import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { AutoAnswer } from "../../queue/ticket-reads/auto-answer-record.types.ts";

/** A run whose automatic answer a person may overrule. */
export type OverrulableEntry = Entry & { autoAnswer: AutoAnswer };
