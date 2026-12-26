import type { AskHold } from "./ask.types.ts";

/** One of the two things the code host is asked of a hold: whether it is to be `on`, and `what` a refusal says could not be done. */
export type Ask = Readonly<{ on: boolean; what: string }>;

/** The ask that holds a pull request, and the head the pull request is read at. */
export type AskRead = Readonly<{ ask: AskHold; head: string }>;
