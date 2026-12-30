/**
 * What a message carries: its words, as written or as a voice can say them, and its buttons.
 */

import { fit } from "../answers/digest-text.ts";
import { spokenForm } from "../answers/spoken.ts";
import type { ButtonCapability, ButtonsOf, SendPlan, TextLimits } from "../core.types.ts";
import type { MessagingEvent } from "../watch/event.types.ts";

/**
 * `event` as a voice can say it (messaging contract 1.2): its text without URLs, and no links. A text that was nothing but a link is named by its key,
 * since a provider refuses an empty one and the event would fail on every tick. The event as observed stays what is judged and fingerprinted.
 */
export function spokenEvent(event: MessagingEvent): MessagingEvent {
  return { ...event, text: spokenForm(event.text) || event.key, links: [] };
}

/**
 * The buttons a message carries: the event's own, on a message that still asks something, and only for a provider that draws them. A cleared notice asks
 * nothing, so it carries none: a button under it would answer a request that is already gone. The key is ABSENT (not empty) otherwise, so a provider
 * that never heard of `actions` is handed the message it always was.
 * @param event the event the message is about
 * @param plan the plan the message was made from
 * @param capabilities what the provider draws
 * @param capabilities.buttons whether the provider draws buttons
 */
export function buttonsFor(event: MessagingEvent, plan: SendPlan, capabilities: ButtonCapability): ButtonsOf {
  return plan.kind !== "cleared" && capabilities.buttons === true && event.actions.length > 0 ? { actions: [...event.actions] } : {};
}

/**
 * The words sent. The text is shortened to `maxText` BEFORE the provider sees it (a provider refuses over-length text; it does not
 * cut it), and it is the TEXT that gives way, never the links: a message that lost its link lost the one thing to act on.
 * @param event the event whose text and links are sent
 * @param plan the plan the text is made for, which sets the prefix
 * @param options the length limits of the text
 * @param options.maxText the longest text the provider takes
 * @param options.reminderMax the most reminders a row gets
 */
export function composeText(event: MessagingEvent, plan: SendPlan, { maxText, reminderMax }: TextLimits) {
  const prefix = plan.kind === "cleared" ? "Cleared: " : (plan.kind === "reminder" ? `Reminder ${plan.reminder} of ${reminderMax}: ` : "");
  const tail = event.links.length > 0 ? `\n${event.links.join("\n")}` : "";
  if (prefix.length + tail.length >= maxText) return fit(`${prefix}${event.text}${tail}`, maxText);
  return `${fit(`${prefix}${event.text}`, maxText - tail.length)}${tail}`;
}
