// @ts-check
/**
 * module: the values of core's the voice plugin keeps a copy of, since a plugin imports core's types only (ADR 0001); `send.test.ts` pins each to core's own
 */

/** `ACKNOWLEDGEMENT` of `src/messaging/converse.ts`: what the listener sends the moment it accepts a message. */
export const ACKNOWLEDGEMENT = "Got it, looking.";
/** `AUDIENCES` of the provider contract. */
export const AUDIENCES: readonly string[] = Object.freeze(["ask", "announcement"]);
/** Where a send with no audience goes. */
export const AUDIENCE_OF_NONE = "ask";
