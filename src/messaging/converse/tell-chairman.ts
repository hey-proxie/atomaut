/**
 * One message to the chairman, cut to what the provider carries, and answered with its ref or the error it failed with.
 */

import type { ConverseStateFields, TellResult } from "../converse.types.ts";

/**
 * Sends one message to the chairman, and returns the ref it was sent under, or the error it failed with.
 * @param converse the converse's state
 * @param text the text to send, cut to what the provider carries
 * @param replyTo the ref of the message it answers
 */
export async function tell(converse: Pick<ConverseStateFields, "send" | "maxText">, text: string, replyTo: string): Promise<TellResult> {
  try {
    const sent = await converse.send({ text: withinLimit(text, converse.maxText), replyTo });
    return { ref: sent.messageRef, error: null };
  } catch (error) {
    return { ref: null, error };
  }
}

/** `text`, cut to `limit`, what the provider will carry, and SAYING so when it had to be */
function withinLimit(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const note = " [cut to fit]";
  return `${text.slice(0, limit - note.length)}${note}`;
}
