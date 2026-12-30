// @ts-check
/**
 * The words of who closed a check.
 */
import type { Closer } from "../check-record.types.ts";

/** The words of who closed a check, as the ticket's comment and a refusal say them. */
export const CLOSER_WORDS: Readonly<Record<Closer, string>> = { board: "the board", agent: "a verifier run", session: "the person's session", person: "a person" };
