/**
 * The token is in the URL (`/bot<token>/`), so every `fetch` goes through `redactingFetch`, and every line this module logs or throws is scrubbed again by the secret's own value.
 */
import type { Secret } from "../../src/messaging/providers/secret.types.ts";
import type { RedactingFetch } from "../../src/plugins/manifest.types.ts";

/**
 * The two destinations of a message, as the messaging contract names them (`AUDIENCE` in `src/messaging/providers/provider-contract.ts`). They are written out here because
 * a plugin imports core's types only, and the contract suite sends to each audience and fails a provider that does not honour it, so the two cannot drift unseen.
 */
const AUDIENCE = Object.freeze({ ask: "ask", announcement: "announcement" });
const AUDIENCES: readonly string[] = Object.freeze(Object.values(AUDIENCE));

export const TELEGRAM_API = "https://api.telegram.org";
export const TELEGRAM_MAX_MESSAGE = 4096;
/** How many Telegram messages one `send` may become. A body longer than this is the core's to shorten, and is refused here. */
export const MAX_PARTS = 5;

const MS_PER_SECOND = 1000;
const TOO_MANY_REQUESTS = 429;
const BAD_REQUEST = 400;
const CLIENT_ERROR_FLOOR = 400;
const SERVER_ERROR_FLOOR = 500;
/** Telegram asks for 1 message per second per chat; the parts of one `send` keep to it, so a long body does not provoke a 429 of its own. */
const PART_SPACING_MS = 1000;
/** A `retry_after` longer than this is not waited for inside a tick: the send fails, the ledger records it, and the next tick tries. */
const MAX_RETRY_WAIT_SECONDS = 60;

/** A request with no answer by then is abandoned and reported as a failure: without it a hung connection holds the send until the process is killed. */
export const REQUEST_TIMEOUT_MS = 30_000;

const NEWLINE = "\n";
/** The last code point that one code unit holds. A character above it is a surrogate pair. */
const LAST_SINGLE_UNIT = 0xffff;

/** Telegram refuses `callback_data` over 64 BYTES (not characters), and refuses a keyboard of more than 100 buttons; one message needs far fewer. */
export const MAX_CALLBACK_DATA_BYTES = 64;
export const MAX_BUTTONS = 8;
export const MAX_BUTTON_LABEL = 64;
/** What Telegram answers when an edit changes nothing: the markup it is asked to remove is already gone, or the text is the text. Either way it is the state asked for. */
const NOT_MODIFIED = /message is not modified/i;

export class TelegramSendError extends Error {
  declare status?: number;
  declare retryAfter?: number;
  /**
   * `message` is already scrubbed.
   * @param message the failure's text, with the token already scrubbed
   * @param options the HTTP status and the retry wait Telegram asked for, when it gave them
   * @param options.status the HTTP status Telegram answered with
   * @param options.retryAfter the seconds Telegram asked the sender to wait
   */
  constructor(message: string, { status, retryAfter }: { status?: number; retryAfter?: number; } = {}) {
    super(message);
    this.name = "TelegramSendError";
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

/** What the HTTP calls of one provider share: the token, the fetch, the endpoint, the deadline, the pause between retries and the log. */
type Wire = {
  token: Secret; guardedFetch: typeof fetch; apiBase: string;
  deadline: (ms: number) => AbortSignal; sleep: (ms: number) => Promise<void>; note: (line: string) => void;
};

/**
 * The Telegram provider, sending only (`poll.ts` adds listening). Every string that reaches `log` is either a number-only line or a `TelegramSendError` message, scrubbed where it is built (`request`, `answerOf`).
 * Each audience has its own chat: an announcement goes to the channel when there is one, and to the chairman's chat when there is not, as every message did before the channel existed.
 * The keyboard goes on the first part only, since that part's id is the `messageRef` the ledger keeps and a press is routed by the message it sits under.
 * The asks list is one message per ask, ticked in place when resolved, plus one pinned message listing what is open. `edit` and `pin` act in the destination's chat, since a message id means something only inside its own chat: an edit that guessed the chat would rewrite another message.
 * An edit is one message, so it refuses past `TELEGRAM_MAX_MESSAGE`. It carries no `reply_markup`, so Telegram takes the keyboard off with it: a resolved ask has nothing left to press.
 * A pin is bookkeeping and never rings, and `pinChatMessage` adds to the pinned list and replaces nothing, so a caller pins the list once and edits it in place.
 * @param given the provider's settings: its token, chats, fetch, log and the request pieces
 * @param given.token the bot's token, as a `Secret`
 * @param given.chatId the chairman's chat id
 * @param given.announcementsChatId the announcements channel's id, when there is one
 * @param given.fetch the fetch the requests go through, before redaction
 * @param given.sleep the pause between parts and between retries
 * @param given.log where the lines go
 * @param given.apiBase the address of the Bot API
 * @param given.deadline the request's clock, injected like `sleep`
 * @param given.redactingFetch the wrapper that scrubs the token from what the fetch does
 */
export function createTelegramProvider({ token, chatId, announcementsChatId, fetch: fetchImpl = globalThis.fetch, sleep = defaultSleep, log = defaultLog, apiBase = TELEGRAM_API, deadline = AbortSignal.timeout, redactingFetch }: {
        token: Secret; chatId: number | string; announcementsChatId?: number | string; fetch?: typeof fetch; sleep?: (ms: number) => Promise<void>;
        log?: (line: string) => void; apiBase?: string; deadline?: (ms: number) => AbortSignal; redactingFetch: RedactingFetch;
    }) {
  checkSettings({ token, chatId, announcementsChatId });
  const { chatFor, destinations } = destinationsOf({ chatId, announcementsChatId });
  const wire: Wire = { token, guardedFetch: redactingFetch(fetchImpl, token), apiBase, deadline, sleep, note: log };
  return providerFrom({ wire, chatId, chatFor, destinations });
}

function checkSettings({ token, chatId, announcementsChatId }: { token: Secret; chatId: number | string; announcementsChatId?: number | string; }): void {
  if (typeof token?.reveal !== "function") throw new TypeError("createTelegramProvider: token must be a Secret (createSecret / readSecretFile)");
  if (chatId === undefined || chatId === null || chatId === "") throw new TypeError("createTelegramProvider: chatId is required");
  if (announcementsChatId === null || announcementsChatId === "") throw new TypeError("createTelegramProvider: announcementsChatId, when given, must be a chat id");
}

type ChatFor = Record<string, number | string>;

function destinationsOf({ chatId, announcementsChatId }: { chatId: number | string; announcementsChatId?: number | string; }): { chatFor: ChatFor; destinations: number; } {
  const chatFor: ChatFor = { [AUDIENCE.ask]: chatId, [AUDIENCE.announcement]: announcementsChatId ?? chatId };
  return { chatFor, destinations: new Set(Object.values(chatFor).map(String)).size };
}

function providerFrom({ wire, chatId, chatFor, destinations }: { wire: Wire; chatId: number | string; chatFor: ChatFor; destinations: number; }) {
  const hasChannel = destinations === AUDIENCES.length;
  return {
    id: "telegram",
    capabilities: capabilitiesOf(destinations),
    clearKeyboard: (messageRef: string) => clearKeyboardIn(wire, chatId, messageRef),
    edit: (given: { messageRef: string; text: string; audience?: string; }) => editIn(wire, chatFor, given),
    pin: (given: { messageRef: string; audience?: string; }) => pinIn(wire, chatFor, given),
    send: (message: { text: string; silent?: boolean; actions?: unknown[]; replyTo?: string; audience?: string; }) => sendMessage({ wire, chatFor, hasChannel, message }),
  };
}

function capabilitiesOf(destinations: number) {
  return Object.freeze({
    silent: true, buttons: true, replies: true, conversation: false, edit: true, pin: true,
    maxText: TELEGRAM_MAX_MESSAGE * MAX_PARTS, ratePerSecond: 1, destinations,
  });
}

async function clearKeyboardIn(wire: Wire, chatId: number | string, messageRef: string): Promise<void> {
  const messageId = messageIdOf(messageRef);
  try {
    await callOnce(wire, "editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } });
  } catch (error) {
    if (!isNotModified(error)) throw error;
  }
}

async function editIn(wire: Wire, chatFor: ChatFor, { messageRef, text, audience }: { messageRef: string; text: string; audience?: string; }): Promise<{ messageRef: string; unchanged: boolean; }> {
  const chat = chatFor[knownAudience(audience)];
  const messageId = messageIdOf(messageRef);
  if (typeof text !== "string" || text === "") throw new RangeError("telegram: text is empty");
  if (text.length > TELEGRAM_MAX_MESSAGE) throw new RangeError(`telegram: an edit is one message and ${text.length} characters exceeds ${TELEGRAM_MAX_MESSAGE}`);
  return editText(wire, { chat_id: chat, message_id: messageId, text }, messageRef);
}

async function pinIn(wire: Wire, chatFor: ChatFor, { messageRef, audience }: { messageRef: string; audience?: string; }): Promise<{ messageRef: string; }> {
  const chat = chatFor[knownAudience(audience)];
  await callOnce(wire, "pinChatMessage", { chat_id: chat, message_id: messageIdOf(messageRef), disable_notification: true });
  return { messageRef };
}

async function sendMessage({ wire, chatFor, hasChannel, message }: { wire: Wire; chatFor: ChatFor; hasChannel: boolean; message: { text: string; silent?: boolean; actions?: unknown[]; replyTo?: string; audience?: string; }; }): Promise<{ messageRef: string; silent: boolean; messageRefs: string[]; audience: string; }> {
  const parts = partsOf(message?.text);
  const audience = audienceOf(message, { hasChannel });
  const silent = message.silent === true;
  const messageRefs = await sendParts({ wire, parts, chat: chatFor[audience], silent, replyTo: message.replyTo, keyboard: keyboardOf(message.actions) });
  return { messageRef: messageRefs[0], silent, messageRefs, audience };
}

async function sendParts({ wire, parts, chat, silent, replyTo, keyboard }: { wire: Wire; parts: string[]; chat: number | string; silent: boolean; replyTo?: string; keyboard: { text: string; callback_data: string; }[][] | undefined; }): Promise<string[]> {
  const messageRefs: string[] = [];
  for (const [index, part] of parts.entries()) {
    if (index > 0) await wire.sleep(PART_SPACING_MS);
    try {
      messageRefs.push(await sendPart(wire, payloadFor({ chatId: chat, text: part, silent, replyTo: index === 0 ? replyTo : undefined, keyboard: index === 0 ? keyboard : undefined })));
    } catch (error) {
      throw partial(error, { index, total: parts.length });
    }
  }
  return messageRefs;
}

/**
 * Asks Telegram for the edit `payload` describes, over `wire`. A text that was already that is no failure: the answer's `unchanged` says so, with the `messageRef` given.
 * @param wire the HTTP calls of the provider
 * @param payload the edit Telegram is asked for
 * @param messageRef the id of the message edited, as it was sent
 */
async function editText(wire: Wire, payload: Record<string, unknown>, messageRef: string): Promise<{ messageRef: string; unchanged: boolean; }> {
  try {
    await callOnce(wire, "editMessageText", payload);
    return { messageRef, unchanged: false };
  } catch (error) {
    if (isNotModified(error)) return { messageRef, unchanged: true };
    throw error;
  }
}

/**
 * Whether the failure is Telegram's 400 "message is not modified", the state an edit asked for.
 * @param error the failure to test
 */
function isNotModified(error: unknown): boolean {
  return error instanceof TelegramSendError && error.status === BAD_REQUEST && NOT_MODIFIED.test(error.message);
}

/**
 * One call, retried ONCE and only when Telegram says 429 and says when.
 * Returns Telegram's `result`
 * An edit that changes nothing is not a failure, so it is not logged as one: a "refused by Telegram" line for it would be a lie.
 * @param wire the HTTP calls of the provider
 * @param method the Bot API method
 * @param payload what is posted
 */
async function callOnce(wire: Wire, method: string, payload: Record<string, unknown>): Promise<Record<string, any>> {
  const first = await attempt(wire, method, payload);
  if (first.ok) return first.result;
  if (isNotModified(first.error)) throw first.error;
  const { status, retryAfter } = first.error;
  if (status !== TOO_MANY_REQUESTS || retryAfter === undefined || retryAfter > MAX_RETRY_WAIT_SECONDS) throw refused(wire, first.error, { retried: false });
  wire.note(`telegram: 429, waiting ${retryAfter}s as Telegram asked, then sending once more`);
  await wire.sleep(retryAfter * MS_PER_SECOND);
  const second = await attempt(wire, method, payload);
  if (second.ok) return second.result;
  throw refused(wire, second.error, { retried: true });
}

/**
 * Logs a failure, with whether the one retry was spent, and hands the error back to throw.
 * @param wire the HTTP calls of the provider
 * @param wire.note where the failure line goes
 * @param error the failure to log
 * @param options the retry that was spent, or not
 * @param options.retried whether the one retry was spent
 */
function refused({ note }: Wire, error: TelegramSendError, { retried }: { retried: boolean; }) {
  const status = error.status ?? 0;
  const kind = status >= CLIENT_ERROR_FLOOR && status < SERVER_ERROR_FLOOR ? "refused by Telegram" : "failed";
  note(`telegram: ${kind}, ${retried ? "still failing after the one retry" : "not retried"}: ${error.message}`);
  return error;
}

/**
 * One HTTP attempt over `wire`.
 * @param wire the HTTP calls of the provider
 * @param method the Bot API method
 * @param payload what is posted
 */
async function attempt(wire: Wire, method: string, payload: Record<string, unknown>): Promise<Attempted> {
  const sent = await request(wire, method, payload);
  return "response" in sent ? answerOf(sent.response, wire.token, method) : sent;
}

/** What one attempt came to: Telegram's `result`, or the failure. */
type Attempted = { ok: true; result: Record<string, any>; } | { ok: false; error: TelegramSendError; };

/**
 * The HTTP request of one attempt at `method` with `payload`, sent by `guardedFetch` to `apiBase` with the `token` and a `deadline`: the response, or the failure of a request that got none.
 * A request with no answer is a send failure like any other, so it is logged (`refused`) and annotated (`partial`).
 * @param wire the HTTP calls of the provider
 * @param wire.token the bot's token, to build the URL and scrub failures
 * @param wire.guardedFetch the fetch the request goes through
 * @param wire.apiBase the address of the Bot API
 * @param wire.deadline the request's clock
 * @param method the Bot API method
 * @param payload what is posted
 */
async function request({ token, guardedFetch, apiBase, deadline }: Wire, method: string, payload: Record<string, unknown>): Promise<{ response: Awaited<ReturnType<Wire["guardedFetch"]>> } | Extract<Attempted, { ok: false }>> {
  try {
    return { response: await postMethod({ wire: { token, guardedFetch, apiBase, deadline }, method, payload }) };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { ok: false, error: new TelegramSendError(token.scrub(`telegram ${method} failed: no response: ${reason}`)) };
  }
}

async function postMethod({ wire, method, payload }: { wire: Pick<Wire, "token" | "guardedFetch" | "apiBase" | "deadline">; method: string; payload: Record<string, unknown>; }): Promise<Awaited<ReturnType<Wire["guardedFetch"]>>> {
  const url = `${wire.apiBase}/bot${wire.token.reveal()}/${method}`;
  const init = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload), signal: wire.deadline(REQUEST_TIMEOUT_MS) };
  return wire.guardedFetch(url, init);
}

/**
 * What Telegram's `response` to `method` says, with the `token` scrubbed from a failure. A failure is described by Telegram's own status and description, which are Telegram's text and not the request's.
 * @param response what the fetch answered
 * @param token the bot's token, to scrub from a failure
 * @param method the Bot API method
 */
async function answerOf(response: Awaited<ReturnType<Wire["guardedFetch"]>>, token: Secret, method: string): Promise<Attempted> {
  const body = await readBody(response);
  if (response.ok && body.ok === true) return { ok: true, result: body.result ?? {} };
  const status = Number(body.error_code ?? response.status);
  const description = typeof body.description === "string" ? body.description : "no description";
  const error = new TelegramSendError(token.scrub(`telegram ${method} failed: ${status} ${description}`), { status, retryAfter: retryAfterOf(body, response) });
  return { ok: false, error };
}

/**
 * Returns the JSON body, or `{}` when there is none to read. Telegram's own failures are JSON; a proxy's error page is not, and the status alone then says what happened.
 * @param response the answer to read
 */
async function readBody(response: Response | Record<string, any>): Promise<Record<string, any>> {
  try {
    const body = await response.json();
    return body !== null && typeof body === "object" ? body : {};
  } catch {
    return {};
  }
}

function retryAfterOf(body: Record<string, any>, response: Response | Record<string, any>): number | undefined {
  const fromBody = Number(body.parameters?.retry_after);
  if (Number.isFinite(fromBody) && fromBody >= 0) return fromBody;
  const fromHeader = Number(response.headers?.get?.("retry-after"));
  return Number.isFinite(fromHeader) && fromHeader >= 0 ? fromHeader : undefined;
}

/**
 * One part of a message.
 * Returns the messageRef
 * @param wire the HTTP calls of the provider
 * @param payload what is posted
 */
async function sendPart(wire: Wire, payload: Record<string, unknown>): Promise<string> {
  const result = await callOnce(wire, "sendMessage", payload);
  if (!Number.isSafeInteger(result.message_id)) throw refused(wire, new TelegramSendError("telegram sendMessage failed: no message_id in the reply"), { retried: false });
  return String(result.message_id);
}

/**
 * Returns the audience, `ask` when absent; an unknown one is refused
 * @param audience the audience the caller named, if any
 */
function knownAudience(audience: string | undefined): string {
  const named = audience ?? AUDIENCE.ask;
  if (!AUDIENCES.includes(named)) throw new RangeError(`telegram: audience ${JSON.stringify(named)} is not one of ${AUDIENCES.join(", ")}`);
  return named;
}

/**
 * Returns the id a `messageRef` names, or refuses it before any request is made
 * @param messageRef the id of a sent message, as text
 */
function messageIdOf(messageRef: string): number {
  const messageId = /^\d+$/.test(messageRef) ? Number(messageRef) : NaN;
  if (!Number.isSafeInteger(messageId) || messageId === 0) throw new TypeError(`telegram: ${JSON.stringify(messageRef)} is not a message id`);
  return messageId;
}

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
function audienceOf(message: { audience?: string; actions?: unknown[]; replyTo?: string; }, { hasChannel }: { hasChannel: boolean; }): string {
  const audience = knownAudience(message.audience);
  if (audience !== AUDIENCE.announcement) return audience;
  if ((message.actions?.length ?? 0) > 0) throw new RangeError("telegram: an announcement is one-way and carries no actions (a message that needs an answer is an ask)");
  if (hasChannel && message.replyTo !== undefined) throw new RangeError("telegram: an announcement in the channel is one-way and carries no replyTo");
  return audience;
}

/**
 * Returns the parts, or a refusal: a provider rejects what it cannot deliver whole rather than cutting it silently. `maxText` is MAX_PARTS whole messages, so the core's shortening still bounds a runaway body while this module cuts what it is given into messages Telegram will take.
 * @param text the message's text
 */
function partsOf(text: unknown): string[] {
  if (typeof text !== "string" || text === "") throw new RangeError("telegram: text is empty");
  const limit = TELEGRAM_MAX_MESSAGE * MAX_PARTS;
  if (text.length > limit) throw new RangeError(`telegram: ${text.length} characters exceeds maxText ${limit}`);
  const parts = splitText(text);
  if (parts.length > MAX_PARTS) throw new RangeError(`telegram: the text needs ${parts.length} messages, over the ${MAX_PARTS} one send may become`);
  return parts;
}

/**
 * `text` as parts of at most `limit` characters, each ending at a line boundary where the text has one. The newline a part ends at is
 * the separator and is not repeated at the head of the next part; a line longer than `limit` is cut at the limit.
 * @param text the text to cut
 * @param limit the most characters a part may have
 */
export function splitText(text: string, limit: number = TELEGRAM_MAX_MESSAGE): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest !== "") rest = takeInto(parts, rest, limit);
  return parts;
}

/**
 * Adds the first part of `text`, of at most `limit` characters, to `parts`, and returns what is left to send.
 * @param parts the parts so far
 * @param text the text still to cut
 * @param limit the most characters a part may have
 */
function takeInto(parts: string[], text: string, limit: number): string {
  const { part, rest } = takeOne(text, limit);
  parts.push(part);
  return rest;
}

/**
 * Returns the first part, and what is left to send. A newline at index 0 would make an empty part, and a line longer than the limit has none to cut at, so it is cut where it stands.
 * @param text the text to cut
 * @param limit the most characters a part may have
 */
function takeOne(text: string, limit: number): { part: string; rest: string; } {
  if (text.length <= limit) return { part: text, rest: "" };
  const lineEnd = text.lastIndexOf(NEWLINE, limit);
  if (lineEnd > 0) return { part: text.slice(0, lineEnd), rest: text.slice(lineEnd + NEWLINE.length) };
  const end = whole(text, limit);
  return { part: text.slice(0, end), rest: text.slice(end) };
}

/**
 * Returns: `end`, moved back by one when it would cut a surrogate pair in half
 * @param text the text being cut
 * @param end the index the cut would be made at
 */
function whole(text: string, end: number): number {
  const isPairStart = (text.codePointAt(end - 1) ?? 0) > LAST_SINGLE_UNIT;
  return isPairStart && end > 1 ? end - 1 : end;
}

/**
 * `actions` as Telegram's inline keyboard, one button per row, or `undefined` for none: a message with no action carries no `reply_markup`.
 * A malformed action is refused whole, before any part is sent: a keyboard missing the button the chairman meant to press is a quieter wrong than none.
 * The provider draws what it is handed and decides nothing about which presses mean what: the closed vocabulary is `inbound.ts`'s, where a press is received.
 * @param actions the buttons the message asks for
 */
function keyboardOf(actions: unknown): { text: string; callback_data: string; }[][] | undefined {
  const noActions = actions === undefined || (Array.isArray(actions) && actions.length === 0);
  if (noActions) return undefined;
  if (!Array.isArray(actions) || actions.length > MAX_BUTTONS) throw new RangeError(`telegram: actions must be a list of at most ${MAX_BUTTONS}`);
  return actions.map((action) => {
    const { label, data } = action ?? {};
    if (typeof label !== "string" || label === "" || label.length > MAX_BUTTON_LABEL) throw new RangeError(`telegram: an action needs a label of 1-${MAX_BUTTON_LABEL} characters`);
    if (typeof data !== "string" || data === "" || Buffer.byteLength(data, "utf8") > MAX_CALLBACK_DATA_BYTES) throw new RangeError(`telegram: an action needs data of 1-${MAX_CALLBACK_DATA_BYTES} bytes`);
    return [{ text: label, callback_data: data }];
  });
}

/**
 * Returns: `disable_notification` is present ONLY when silent: an ordinary message carries no such key; `reply_markup` ONLY with a keyboard.
 * No `parse_mode` is set: a quoted title with a stray `_` or `<` would make Telegram refuse the whole message under Markdown or HTML, and a crafted one could inject markup.
 * @param given the message's payload parts
 * @param given.chatId the chat the message goes to
 * @param given.text the part's text
 * @param given.silent whether the message is silent
 * @param given.replyTo the message this one replies to, when it does
 * @param given.keyboard the buttons under the message, when it has any
 */
function payloadFor({ chatId, text, silent, replyTo, keyboard }: { chatId: number | string; text: string; silent: boolean; replyTo?: string; keyboard?: { text: string; callback_data: string; }[][]; }): Record<string, unknown> {
  const payload = { chat_id: chatId, text };
  if (silent) Object.assign(payload, { disable_notification: true });
  if (keyboard !== undefined) Object.assign(payload, { reply_markup: { inline_keyboard: keyboard } });
  if (replyTo !== undefined && Number.isSafeInteger(Number(replyTo))) {
    Object.assign(payload, { reply_parameters: { message_id: Number(replyTo), allow_sending_without_reply: true } });
  }
  return payload;
}

/**
 * Says how much of a split message was already delivered when a later part failed: the core retries a failed send whole, so the
 * chairman may see the earlier parts twice, and an error that does not say so hides the cause of the duplicate.
 * @param error the failure of the part that did not go
 * @param progress how far the split message got
 * @param progress.index the part that failed, counted from 0
 * @param progress.total how many parts the message has
 */
function partial(error: unknown, { index, total }: { index: number; total: number; }): unknown {
  if (index === 0 || !(error instanceof TelegramSendError)) return error;
  const wrapped = new TelegramSendError(`${error.message} (part ${index + 1} of ${total}; the ${index} before it WERE delivered)`, { status: error.status, retryAfter: error.retryAfter });
  return wrapped;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

function defaultLog(line: string) {
  console.error(line);
}
