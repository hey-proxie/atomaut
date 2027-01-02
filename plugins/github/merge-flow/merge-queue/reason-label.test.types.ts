/** What GitHub refuses a call with, or null when it takes it. */
export type Refusal = (arguments_: string[]) => string | null;
