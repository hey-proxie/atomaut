/** The reasons an update is dropped on identity or shape. Distinct, so a ledger reader can tell a stranger from an edit. */
export const DROP_REASON = Object.freeze({
  malformed: "malformed",
  unsupportedType: "unsupported-type",
  edited: "edited",
  channelPost: "channel-post",
  noSender: "no-sender",
  wrongUser: "wrong-user",
  notPrivateChat: "not-private-chat",
  wrongChat: "wrong-chat",
  forwarded: "forwarded",
  notText: "not-text",
  unknownCallbackData: "unknown-callback-data",
  noIdentity: "no-identity",
  wrongIdentity: "wrong-identity",
});
