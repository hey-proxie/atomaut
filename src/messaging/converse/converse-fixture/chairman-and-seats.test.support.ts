/** The chairman and the seats of a converse run, and an update as the chairman sends it. */

import { FALLBACK_RECIPIENT, RECIPIENT } from "../../converse.ts";
import type { Roster } from "./chairman-and-seats.test.support.types.ts";

export const CHAIRMAN = Object.freeze({ userId: 4242, chatId: 4242 });
export const OTHER_CHAIRMAN = Object.freeze({ userId: 4243, chatId: 4243 });
/**
 * The liaison and ceo are working by default: `promptOrQueue` types into a seat between tasks; for one that is not, it queues for the liaison and refuses for any other. Every case written for the queue keeps a busy liaison.
 * `CEO_FREE` is the same roster with a ceo that can be typed into, which is the only way an order reaches it.
 * `IDLE_ROSTER` is the roster the direct-delivery cases name.
 */
export const ROSTER: Roster = [{ label: "liaison", status: "working" }, { label: "ceo", status: "working" }, { label: "worker-7", status: "idle" }, { label: "reviewer-3", status: "idle" }];
export const IDLE_ROSTER: Roster = ROSTER.map((agent) => ({ ...agent, status: "idle" }));
export const CEO_FREE: Roster = ROSTER.map((agent) => (agent.label === FALLBACK_RECIPIENT ? { ...agent, status: "idle" } : agent));
export const WITHOUT_LIAISON: Roster = CEO_FREE.filter((agent) => agent.label !== RECIPIENT);

/**
 * @param id the update's number; the message gets 100 plus it
 * @param more message fields that replace the defaults, such as the text
 */
export function chairmanUpdate(id: number, more: Record<string, unknown> = {}) {
  return { update_id: id, message: { message_id: 100 + id, from: { id: CHAIRMAN.userId }, chat: { id: CHAIRMAN.chatId, type: "private" }, text: "why did the merge queue stall?", ...more } };
}
