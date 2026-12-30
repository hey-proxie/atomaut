import type { Accepted, ChairmanIds, ChatSeen, Facts, Handled, InboundBook, InboundBookSite, InboundPorts, VerdictLine, VerdictRecord } from "./inbound.types.ts";
import { parseButtonData } from "./inbound/button-data.ts";
import { CHAT_SEEN, chatNotice, chatsSeen } from "./inbound/chat-notices.ts";
import { classifyText,VERDICT } from "./inbound/classify.ts";
import { DROP_REASON } from "./inbound/drop-reason.ts";
import { acceptEvent } from "./inbound/event-identity.ts";
import { acceptUpdate } from "./inbound/update-identity.ts";
import { checkedChairman, isObject, safeId } from "./inbound/wire-values.ts";
import { asWritten } from "./ledger/ledger.ts";
import type { LedgerLine } from "./ledger/ledger.types.ts";
import type { InboundEvent } from "./providers/provider-contract.types.ts";

const BRAND = Symbol("chairman-accepted-update");
/** What was minted, and for whom. */
const MINTED: WeakMap<object, ChairmanIds> = new WeakMap();

/**
 * The check the chairman-attributed writer makes: this module minted it, after classifying it, for THIS chairman.
 *
 * `chairman` is the ids the CALLER is configured with, never read off the value.
 * @throws {TypeError} when the chairman's ids are not both safe integers: a check that cannot say who it checks for is not run
  * The brand is a module-private Symbol that a copy does not carry, and the registry holds the ids a value was minted for, since the brand alone does not say which chairman was checked.
  * @param value what the caller holds, which may be anything
  * @param chairman the ids the caller is configured with
  * @param chairman.userId the chairman's user id
  * @param chairman.chatId the chairman's chat id
 */
export function isAccepted(value: unknown, chairman: ChairmanIds): value is Accepted {
  const { userId, chatId } = checkedChairman({ chairman });
  if (!isObject(value)) return false;
  const minted = MINTED.get(value);
  return minted !== undefined && minted.userId === userId && minted.chatId === chatId && (value as Record<symbol, unknown>)[BRAND] === true;
}

/**
 * `ledger` is `createLedger(...)` from ./ledger.ts (its `append` and `read`). Its `now` stamps the lines, so a test owns the clock. `identity` is the
 * provider's, which `accept` checks an `InboundEvent` against; with none, every event is dropped.
  * The ledger is the memory of what was handled, so a restarted listener handed the same batch acts on none of it twice.
  * A chat already recorded writes no second line, and a chat notice is answered `noted`, not `ignore`, which names a chat and so would have the listener leave it.
  * A button's data is classified by vocabulary and not as text, and a withheld message is a secret nobody is sure of, so it is handled as one.
  * The line is written before the caller is told what to do: a crash between the two loses one message and never repeats one.
  * A secret's line holds no hash, since a hash of a bare password is a dictionary away from the password.
  * @param need what the inbound listener is built from
  * @param need.ledger the ledger the lines are appended to
  * @param need.chairman the ids the chairman is configured with
  * @param need.identity the provider's declared identity, if any
 */
export function createInbound({ ledger, chairman, identity }: InboundPorts) {
  checkedChairman({ chairman });
  const book = inboundBook({ ledger, chairman, identity, lines: ledger.read() });
  return {
    accept: (event: InboundEvent | unknown): Handled => acceptInbound(book, event),
    handle: (update: unknown): Handled => handleInbound(book, update),
  };
}

function inboundBook({ ledger, chairman, identity, lines }: InboundBookSite): InboundBook {
  const taken = lines.filter((line) => line.direction === "in" && Number.isSafeInteger(line.updateId));
  return {
    ledger, chairman,
    declared: typeof identity?.from === "string" && identity.from !== "" ? identity.from : null,
    seen: new Set(taken.filter((line) => !isEventLine(line)).map((line) => line.updateId)),
    heard: new Set(taken.filter(isEventLine).map((line) => line.updateId)),
    knownChats: new Set(chatsSeen(lines).map((chat) => chat.chatId)),
  };
}

/**
 * Whether `line` is an event's, whose ids are not Telegram's: it has a `from`, which is written as `null` when no identity was declared.
 * @param line an inbound ledger line
 */
const isEventLine = (line: LedgerLine): boolean => asWritten(line).from !== undefined;

function acceptInbound(book: InboundBook, event: InboundEvent | unknown): Handled {
  const updateId = isObject(event) ? safeId(event.id) : null;
  if (updateId !== null && book.heard.has(updateId)) return { action: "replayed", updateId };
  const acceptance = acceptEvent(event, { declared: book.declared, chairman: book.chairman });
  if (acceptance.ok) return classified(book, acceptance.accepted, acceptance.facts);
  return dropped(book, acceptance.facts, acceptance.reason);
}

function handleInbound(book: InboundBook, update: unknown): Handled {
  const updateId = isObject(update) ? safeId(update.update_id) : null;
  if (updateId !== null && book.seen.has(updateId)) return { action: "replayed", updateId };
  const notice = chatNotice(update, book.chairman);
  if (notice !== null) return noted(book, notice);
  const acceptance = acceptUpdate(update, { chairman: book.chairman });
  if (acceptance.ok) return classified(book, acceptance.accepted, acceptance.facts);
  return dropped(book, acceptance.facts, acceptance.reason);
}

function classified(book: InboundBook, accepted: Accepted, facts: Facts): Handled {
  if (accepted.kind === "button" && parseButtonData(accepted.data).kind === "unknown") return dropped(book, facts, DROP_REASON.unknownCallbackData);
  const result = accepted.kind === "button" ? { verdict: VERDICT.forward } : classifyText(accepted.text);
  if (result.verdict === VERDICT.forward) {
    record(book, facts, { verdict: VERDICT.forward, reason: null });
    return { action: "forward", accepted: mint(accepted, book.chairman) };
  }
  const isSecret = result.verdict === VERDICT.drop || result.verdict === VERDICT.withhold;
  record(book, facts, { verdict: result.verdict, reason: result.reason, hashed: !isSecret });
  const deleteMessage = isSecret && accepted.from === undefined ? { chatId: accepted.chatId, messageId: accepted.messageId } : null;
  return { action: "reply", reason: result.reason, text: result.reply, chatId: accepted.chatId, deleteMessage };
}

function record(book: InboundBook, facts: Facts, { verdict, reason, hashed = true }: VerdictRecord) {
  book.ledger.append(inboundLine({ ...facts, verdict, reason, hashed }));
  if (facts.updateId !== null) (facts.event === undefined ? book.seen : book.heard).add(facts.updateId);
}

function dropped(book: InboundBook, facts: Facts, reason: string): Handled {
  record(book, facts, { verdict: VERDICT.drop, reason });
  return { action: "ignore", reason, chatId: facts.chatId, chatType: facts.chatType };
}

function noted(book: InboundBook, chat: ChatSeen): Handled {
  const isRecorded = !book.knownChats.has(chat.chatId);
  if (isRecorded) {
    book.ledger.append({ direction: CHAT_SEEN, chatId: chat.chatId, type: chat.type, title: chat.title });
    book.knownChats.add(chat.chatId);
  }
  return { action: "noted", chatId: chat.chatId, recorded: isRecorded };
}

/**
 * The line for one verdict. Ids are recorded only when they are integers; the content only as a length and (but for a secret) a hash; `from` only for an event.
  * A dropped message is attacker-chosen text, and a refused one may have been a secret the classifier half-recognised, so the line never holds the text.
  * @param need the fields of the line
  * @param need.updateId the provider's update id, if it is an integer
  * @param need.userId the sender's id, if it is an integer
  * @param need.chatId the chat's id, if it is an integer
  * @param need.chatType the chat's type, if it is a known one
  * @param need.kind whether a message or a button press
  * @param need.length the length of the text, if any
  * @param need.sha256 the hash of the text, if any
  * @param need.event the declared identity, for an event only
  * @param need.verdict the classifier's verdict
  * @param need.reason why it was dropped or withheld, if it was
  * @param need.hashed whether the hash is kept
 */
function inboundLine({ updateId, userId, chatId, chatType, kind, length, sha256, event, verdict, reason, hashed }: VerdictLine) {
  return { direction: "in", updateId, verdict, reason, kind, userId, chatId, chatType, length, sha256: hashed ? sha256 : null, ...event };
}

/**
 * The accepted value. Frozen, branded, registered against the chairman it was minted for. Called only by `handle`, after the classifier.
  * @param fields the fields the value holds
  * @param target the chairman the value is minted for
  * @param target.userId the chairman's user id
  * @param target.chatId the chairman's chat id
 */
function mint(fields: Accepted, { userId, chatId }: ChairmanIds): Accepted {
  const value = { ...fields };
  Object.defineProperty(value, BRAND, { value: true, enumerable: false });
  MINTED.set(value, { userId, chatId });
  return Object.freeze(value);
}
