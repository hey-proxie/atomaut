/** A resolved ask's messages, edited to open with the tick and the outcome. */
import { describeError, STATUS } from "../ledger/ledger.ts";
import { AUDIENCE } from "../providers/provider-contract/audience.ts";
import type { Message } from "./ask-fold.types.ts";
import type { AsksEffects } from "./asks.types.ts";
import { fit } from "./cut-text.ts";
import type { ResolvedCall, TickEdits, TickedTextOptions } from "./ticked-message.types.ts";

/** The mark a resolved ask's message starts with: the check-mark emoji (U+2705) the chat shows, written by its code point. */
export const TICK = String.fromCodePoint(0x27_05);

const OUTCOME_SEPARATOR = " — ";

/**
 * The resolved ask is recorded as `sent` with `edited`, not a status of its own, because what reads "this key was cleared" (`readEpisodeStart`, the snooze, `measure`) looks for exactly that.
 * Every message of an ask is ticked, not only the latest, because a changed brief is a message of its own and the first would otherwise read as open for ever.
 * @param effects the state and ports the asks close over
 * @param call the key and the outcome of the resolved ask
 * @param call.key the ask's key
 * @param call.outcome how the ask was resolved
 */
export async function didTickResolved(effects: AsksEffects, { key, outcome }: ResolvedCall): Promise<boolean> {
  const { state, kept, maxText, append } = effects;
  const ask = state.asks.get(key);
  const isUnusableAsk = !kept || ask === undefined || ask.state !== "open" || ask.messages.length === 0;
  if (isUnusableAsk) return false;
  const shown = (message: Message) => tickedText({ outcome, firstLine: message.firstLine, maxText });
  const record = { key, kind: "cleared", edited: true, audience: AUDIENCE.ask, askId: ask.askId, row: ask.row, outcome };
  if (!await didEditEveryMessage(effects, { messages: ask.messages, shown, record })) return false;
  append({ ...record, status: STATUS.sent, providerMessageId: ask.messages[0].ref, editedRefs: ask.messages.map((message) => message.ref), text: shown(ask.messages[0]) });
  return true;
}

/**
 * Edits every message of the ask, in order. An edit to what already reads so is a success (`unchanged`), so a retry after a partial failure is safe.
 * @param effects the provider and the ledger writer
 * @param effects.provider the messaging provider
 * @param effects.append writes a ledger line
 * @param edits the messages, how each reads, and the line to write on failure
 * @param edits.messages the ask's messages, in the order sent
 * @param edits.shown renders the text a message is edited to
 * @param edits.record the fields of the line written on failure
 */
async function didEditEveryMessage({ provider, append }: AsksEffects, { messages, shown, record }: TickEdits): Promise<boolean> {
  try {
    for (const message of messages) await provider.edit?.({ messageRef: message.ref, text: shown(message), audience: AUDIENCE.ask });
    return true;
  } catch (error) {
    append({ ...record, status: STATUS.failed, error: describeError(error) });
    return false;
  }
}

/**
 * `<TICK> <outcome> — <first line>`, cut to `maxText` at the FIRST LINE: the tick and the outcome are what the edit exists to say.
 * @param options the outcome, the first line and the limit
 * @param options.outcome how the ask was resolved
 * @param options.firstLine the first line of the ask's message
 * @param options.maxText the most characters the message may hold
 */
export function tickedText({ outcome, firstLine, maxText }: TickedTextOptions): string {
  const head = `${TICK} ${fit(outcome, maxText - TICK.length - 1)}`;
  const room = maxText - head.length - OUTCOME_SEPARATOR.length;
  return room > 0 ? `${head}${OUTCOME_SEPARATOR}${fit(firstLine, room)}` : head;
}
