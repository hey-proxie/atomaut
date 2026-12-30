/** The items for what only the person's session can do. */
import { SESSION_ASK_PREFIX } from "../../ticket-mode/session-asks/session-ask-words.ts";
import type { SessionAsk } from "../../ticket-mode/session-asks/session-asks.types.ts";
import type { AttentionItem } from "../needs-attention.types.ts";

/**
 * Each session ask the board lists: a run waits on something only the person's session can do. PURE.
 * @param asks the session asks to list, each with its run's key
 */
export const askItems = (asks: readonly SessionAsk[]): AttentionItem[] =>
  asks.map(({ key, ask, sentAt }) => ({ kind: "session-ask", key, ask, reason: `${SESSION_ASK_PREFIX}${ask}`, since: sentAt, act: answerAct(key, asks.filter((other) => other.key === key).length) }));

/** The call that answers an ask of the run `key`, which has `open` asks listed: with more than one, the tool needs to be told which. PURE. */
const answerAct = (key: string, open: number): string => {
  const which = open > 1 ? `ask: "<this item's ask field, from detail: true>", ` : "";
  return `answer_session_ask(key: "${key}", ${which}result: "<what you saw>") once you have run it`;
};
