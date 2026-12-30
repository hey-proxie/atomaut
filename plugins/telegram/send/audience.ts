import type { ChannelFlag, MessageRouting } from "./audience.types.ts";

/**
 * The two destinations of a message, as the messaging contract names them (`AUDIENCE` in `src/messaging/providers/provider-contract/audience.ts`). They are written out here because
 * a plugin imports core's types only, and the contract suite sends to each audience and fails a provider that does not honour it, so the two cannot drift unseen.
 */
export const AUDIENCE = Object.freeze({ ask: "ask", announcement: "announcement" });
export const AUDIENCES: readonly string[] = Object.freeze(Object.values(AUDIENCE));

/**
 * Returns where the message is for. An absent audience is `ask`, the only destination there was; an unknown one is refused, and so is an
 * announcement that asks for an answer, before any part is sent. The channel is one-way, so an announcement there carries no actions and no `replyTo`; with no channel it is in the chairman's chat, where `replyTo` is accepted, since refusing it would fail every such notice.
 * @param message the message to be sent
 * @param message.audience the audience the message is for, when it names one
 * @param message.actions the buttons the message asks for
 * @param message.replyTo the message this one replies to, when it does
 * @param options what the provider has
 * @param options.hasChannel whether the announcements channel is set up
 */
export function audienceOf(message: MessageRouting, { hasChannel }: ChannelFlag): string {
  const audience = knownAudience(message.audience);
  if (audience !== AUDIENCE.announcement) return audience;
  if ((message.actions?.length ?? 0) > 0) throw new RangeError("telegram: an announcement is one-way and carries no actions (a message that needs an answer is an ask)");
  if (hasChannel && message.replyTo !== undefined) throw new RangeError("telegram: an announcement in the channel is one-way and carries no replyTo");
  return audience;
}

/**
 * Returns the audience, `ask` when absent; an unknown one is refused
 * @param audience the audience the caller named, if any
 */
export function knownAudience(audience: string = AUDIENCE.ask): string {
  if (!AUDIENCES.includes(audience)) throw new RangeError(`telegram: audience ${JSON.stringify(audience)} is not one of ${AUDIENCES.join(", ")}`);
  return audience;
}
