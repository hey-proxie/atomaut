import type { AutoAnswer } from "../../queue/auto-answer-record.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";

/** A run whose automatic answer a person may overrule. */
export type OverrulableEntry = Entry & { autoAnswer: AutoAnswer };
