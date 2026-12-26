import type { Entry } from "./queue-entries-and-outcomes.ts";

/** The prompt of a declined run, with the fields a person sees, and when it was declined. */
export type DeclinedPromptAt = { prompt: Pick<NonNullable<Entry["declined"]>, "command" | "warning" | "agent">; now: number };
