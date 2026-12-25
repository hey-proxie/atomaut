import type { Handled } from "../../src/messaging/inbound.ts";
import type { ListenOptions } from "../../src/messaging/providers/provider-contract.types.ts";
import type { Secret } from "../../src/messaging/providers/secret.types.ts";
import type { RedactingFetch } from "../../src/plugins/manifest.types.ts";
import { createTelegramProvider, TELEGRAM_API } from "./send.ts";
import { TelegramApiError } from "./telegram-api-error.ts";

export { TelegramApiError };

/** How long Telegram holds one `getUpdates` open when nothing arrives. */
export const LONG_POLL_SECONDS = 50;
/** A request that outlives the long poll by more than this has lost its connection, and is abandoned rather than awaited forever. */
const REQUEST_SLACK_MS = 10_000;
const MS_PER_SECOND = 1000;
export const BACKOFF_INITIAL_MS = 1000;
/** The ceiling a run of failures backs off to: a listener whose network is down should come back within a minute of it returning. */
export const BACKOFF_CEILING_MS = 60_000;
/** How long without one good poll before the listener says it hears nothing (HEY-364). One lost poll is made good within seconds. */
const DEAF_AFTER_MS = 5 * 60_000;
const MS_PER_MINUTE = 60_000;
const CONFLICT = 409;
const GROUP_CHAT_TYPES = new Set(["group", "supergroup", "channel"]);
/**
 * `my_chat_member` and `channel_post` are for `chat-seen`, so the listener learns the id of a channel the bot is added to.
 * The core records them as `noted` and never acts on either, and a `noted` is never a chat to leave.
 */
export const ALLOWED_UPDATES = Object.freeze(["message", "callback_query", "my_chat_member", "channel_post"]);

/**
 * Telegram answered 409: somebody else is polling this bot (or a webhook is set on it). The listener refuses to run and says so. It carries `refusal: true`, which is how the messaging
 * contract says a failure restarting cannot mend, so the core's listener exits as it did for this class.
 */
export class PollConflictError extends TelegramApiError {
  readonly refusal = true;

  /** `message`: already scrubbed */
  constructor(message: string) {
    super(message, { status: CONFLICT });
    this.name = "PollConflictError";
  }
}

/**
 * The send-only provider plus the inbound half: `poll(cursor, signal)` per docs/messaging.md, and the four calls the listener makes in
 * answer to what `inbound.handle` says to do. `chatId` is the chairman's, which `send` speaks to.
 * It opens no inbound port: the listener asks Telegram, and Telegram never calls it.
 * `poll` returns at once with nothing when its signal is aborted, so the listener's shutdown does not wait out a long poll.
 * @param options the provider's settings
 * @param options.token the bot token
 * @param options.chatId the chairman's chat
 * @param options.announcementsChatId the announcements chat, when there is one
 * @param options.fetch the fetch seam the requests go through
 * @param options.sleep the wait seam the listener's retries use
 * @param options.log where log lines go
 * @param options.apiBase the Bot API's base address
 * @param options.listenSeconds how long Telegram holds each long poll open
 * @param options.redactingFetch the fetch that scrubs the token from what it sends
 */
export function createTelegramPollingProvider(options: {
        token: Secret; chatId: number | string; announcementsChatId?: number | string; fetch?: typeof fetch; sleep?: (ms: number) => Promise<void>;
        log?: (line: string) => void; apiBase?: string; listenSeconds?: number; redactingFetch: RedactingFetch;
    }) {
  const { token, fetch: fetchImpl = globalThis.fetch, apiBase = TELEGRAM_API, listenSeconds = LONG_POLL_SECONDS, redactingFetch } = options;
  const sender = createTelegramProvider(options);
  const call = callerFor({ token, fetch: fetchImpl, apiBase, redactingFetch });
  return pollingProviderFrom({ sender, call, listenSeconds });
}

function pollingProviderFrom({ sender, call, listenSeconds }: { sender: ReturnType<typeof createTelegramProvider>; call: ReturnType<typeof callerFor>; listenSeconds: number; }) {
  return {
    ...sender,
    capabilities: Object.freeze({ ...sender.capabilities, conversation: true }),
    listen(listening: ListenOptions): Promise<void> { return runListener({ ...listening, provider: this }); },
    poll: (cursor: number | undefined, signal?: AbortSignal) => pollUnlessAborted(call, { cursor, signal }, listenSeconds),
    answerCallbackQuery: (callbackQueryId: string) => answerButton(call, callbackQueryId),
    leaveChat: (chatId: number) => leaveGroup(call, chatId),
    deleteMessage: (target: { chatId: number; messageId: number | null; }) => deleteMessageIn(call, target),
  };
}

async function pollUnlessAborted(call: ReturnType<typeof callerFor>, given: Parameters<typeof longPoll>[1], listenSeconds: number): Promise<{ updates: any[]; cursor: number | undefined; }> {
  if (given.signal?.aborted) return { updates: [], cursor: given.cursor };
  return longPoll(call, given, listenSeconds);
}

async function answerButton(call: ReturnType<typeof callerFor>, callbackQueryId: string): Promise<void> {
  await call("answerCallbackQuery", { callback_query_id: callbackQueryId });
}

async function leaveGroup(call: ReturnType<typeof callerFor>, chatId: number): Promise<void> {
  await call("leaveChat", { chat_id: chatId });
}

async function deleteMessageIn(call: ReturnType<typeof callerFor>, { chatId, messageId }: { chatId: number; messageId: number | null; }): Promise<void> {
  if (messageId === null) throw new TypeError("deleteMessage: the update named no message id to delete");
  await call("deleteMessage", { chat_id: chatId, message_id: messageId });
}

/**
 * One long poll of `listenSeconds` through `call`, from the `cursor` given; aborting the `signal` ends it with nothing.
 * Only the listener may call this: a second `getUpdates` caller is a 409.
 * An abort rejects the fetch, which is the shutdown working, not a failure to back off from.
 * @param call the Bot API caller the poll goes through
 * @param given the offset to ask from, and the signal that ends the poll
 * @param given.cursor the offset to ask from; undefined asks for whatever Telegram still holds
 * @param given.signal aborts the poll, which then returns with nothing
 * @param listenSeconds how long Telegram holds the poll open
 */
async function longPoll(call: ReturnType<typeof callerFor>, { cursor, signal }: { cursor: number | undefined; signal?: AbortSignal }, listenSeconds: number): Promise<{ updates: any[]; cursor: number | undefined; }> {
  const payload = { timeout: listenSeconds, allowed_updates: ALLOWED_UPDATES, ...(cursor === undefined ? {} : { offset: cursor }) };
  try {
    const updates = await call("getUpdates", payload, { signal, timeoutMs: listenSeconds * MS_PER_SECOND + REQUEST_SLACK_MS });
    return { updates: Array.isArray(updates) ? updates : [], cursor: nextCursor(Array.isArray(updates) ? updates : [], cursor) };
  } catch (error) {
    if (signal?.aborted) return { updates: [], cursor };
    throw error;
  }
}

/**
 * One Telegram Bot API method, as a function. Every failure is scrubbed of the token and carries the status.
 * The token is in the URL, so every request goes through `redactingFetch`.
 * @param given the token, the fetch seam, the API base and the redacting fetch
 * @param given.token the bot token
 * @param given.fetch the fetch the requests are sent with
 * @param given.apiBase the Bot API's base address
 * @param given.redactingFetch the fetch that scrubs the token from what it sends
 */
function callerFor({ token, fetch: fetchImpl, apiBase, redactingFetch }: { token: Secret; fetch: typeof fetch; apiBase: string; redactingFetch: RedactingFetch; }): (method: string, payload: Record<string, unknown>, options?: { signal?: AbortSignal; timeoutMs?: number; }) => Promise<any> {
  const guarded = redactingFetch(fetchImpl, token);
  return (method, payload, options) => callMethod({ guarded, token, apiBase, method, payload, options });
}

async function callMethod({ guarded, token, apiBase, method, payload, options }: { guarded: typeof fetch; token: Secret; apiBase: string; method: string; payload: Record<string, unknown>; options?: { signal?: AbortSignal; timeoutMs?: number; }; }): Promise<any> {
  const { signal, timeoutMs = REQUEST_SLACK_MS } = options ?? {};
  const limit = AbortSignal.timeout(timeoutMs);
  const response = await guarded(`${apiBase}/bot${token.reveal()}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
    signal: signal === undefined ? limit : AbortSignal.any([signal, limit]),
  });
  const body = await readBody(response);
  if (response.ok && body.ok === true) return body.result;
  throw failureOf({ token, method, status: response.status, body });
}

function failureOf({ token, method, status, body }: { token: Secret; method: string; status: number; body: Awaited<ReturnType<typeof readBody>>; }): TelegramApiError {
  const code = Number(body.error_code ?? status);
  const description = typeof body.description === "string" ? body.description : "no description";
  if (code === CONFLICT) return new PollConflictError(token.scrub(conflictMessage(code, description)));
  return new TelegramApiError(token.scrub(`telegram ${method} failed: ${code} ${description}`), { status: code });
}

/**
 * Returns the JSON body, or `{}` when there is none to read.
 * Telegram's own failures are JSON; a proxy's error page is not, and the status alone then says what happened.
 * @param response the answer from Telegram, or a stand-in for it
 */
async function readBody(response: Response | Record<string, any>): Promise<Record<string, any>> {
  try {
    const body = await response.json();
    return body !== null && typeof body === "object" ? body : {};
  } catch {
    return {};
  }
}

/**
 * Returns what to do about a 409, which is the one failure with a remedy the operator owns.
 * @param status the HTTP status Telegram answered with
 * @param description the description Telegram gave, or a stand-in
 */
function conflictMessage(status: number, description: string): string {
  return `telegram answered ${status} Conflict (${description}): another process is polling this bot, or a webhook is set on it. `
    + "Stop the other poller (a second `messaging:listen`, a `messaging:pair` still running, or another host using this token) and start this one again.";
}

/**
 * Returns the offset that confirms everything seen: the last id plus one, never lower than before.
 * @param updates the updates a poll returned
 * @param cursor the offset the poll asked from
 */
export function nextCursor(updates: unknown[], cursor: number | undefined): number | undefined {
  const ids = updates.map((update) => (update as { update_id?: unknown } | null | undefined)?.update_id).filter(Number.isSafeInteger) as number[];
  return ids.length === 0 ? cursor : Math.max(cursor ?? 0, ...ids.map((id) => id + 1));
}

export type PollingProvider = ReturnType<typeof createTelegramPollingProvider>;

/**
 * THE LISTENER'S LOOP. Returns when `signal` aborts; throws `PollConflictError` on a 409 and whatever the ledger or offset file throws
 * that cannot be retried past. Every other failure of a poll is waited out on `sleep` (the injected clock) and retried.
 * A poll counts as a success only once its batch is handled and its offset kept, so a ledger that cannot be written keeps backing off.
 * @param given the listener's options, with the provider it polls
 * @param given.provider the provider the listener polls
 * @param given.inbound the core's inbound handler
 * @param given.offsets where the offset is kept
 * @param given.chairman the chairman's user and chat
 * @param given.onForward called with each forwarded message
 * @param given.sleep the wait used between retries
 * @param given.signal aborts the loop
 * @param given.log where log lines go
 * @param given.now the clock the time without a good poll is measured on
 */
export async function runListener({ provider, inbound, offsets, chairman, onForward = () => {}, sleep, signal, log = () => {}, now = Date.now }: ListenOptions & { provider: PollingProvider; now?: () => number; }): Promise<void> {
  const polling: Polling = { provider, offsets, parts: partsFor({ provider, inbound, chairman, onForward, log }), signal };
  await listenLoop({ polling, cursor: offsets.read(), log, sleep, hearing: hearingOn(now, log) });
}

function partsFor({ provider, inbound, chairman, onForward, log }: { provider: PollingProvider; inbound: Polling["parts"]["inbound"]; chairman: { userId: number; chatId: number; }; onForward: (accepted: Readonly<Record<string, any>>) => Promise<void> | void; log: (line: string) => void; }): Polling["parts"] {
  return { inbound, answer: answererFor({ provider, chairman, log }), perform: performerFor({ provider, chairman, onForward, log }) };
}

async function listenLoop({ polling, cursor, log, sleep, hearing }: { polling: Polling; cursor: Cursor; log: (line: string) => void; sleep: ListenOptions["sleep"]; hearing: Hearing; }): Promise<void> {
  let current = cursor;
  let waited: number | null = null;
  while (polling.signal?.aborted !== true) {
    try {
      current = await heardPoll(polling, current, hearing);
      waited = null;
    } catch (error) {
      waited = await backOff(error, waited, { log, sleep, hearing });
    }
  }
}

/** A poll that got no answer, apart from a failure to handle the batch of one that did. */
type LostPoll = Error & { isLostPoll: true };

const lostPoll = (cause: unknown): LostPoll => Object.assign(new Error("the poll got no answer", { cause }), { isLostPoll: true as const });

const isLostPoll = (error: unknown): error is LostPoll => (error as Partial<LostPoll> | null)?.isLostPoll === true;

/** One poll from `cursor` through `polling`, which `hearing` is told of when it answers, and its batch handled. A conflict is thrown as it is. */
async function heardPoll(polling: Polling, cursor: Cursor, hearing: Hearing): Promise<Cursor> {
  const batch = await polling.provider.poll(cursor, polling.signal).catch((error: unknown) => { throw error instanceof PollConflictError ? error : lostPoll(error); });
  hearing.good();
  return handleAndKeep(polling, cursor, batch);
}

/** The offset a poll asks from. */
type Cursor = ReturnType<ListenOptions["offsets"]["read"]>;

/** What one poll answers. */
type Batch = Awaited<ReturnType<PollingProvider["poll"]>>;

/** What the loop is told of each poll. */
type Hearing = { good: () => void; failed: (reason: string) => void };

/**
 * Keeps when the last good poll was, from now, and says with `log` once when there has been none for {@link DEAF_AFTER_MS}, and once when polls work again.
 * @param now the clock
 * @param log where log lines go
 */
function hearingOn(now: () => number, log: (line: string) => void): Hearing {
  let heard: Heard = { goodAt: now(), isSaid: false };
  return {
    good: () => { heard = heardAgain(heard, now(), log); },
    failed: (reason) => { heard = stillDeaf(heard, now(), () => log(deafLine(now() - heard.goodAt, reason))); },
  };
}

/** When the last good poll was, and whether it has been said that there is none. */
type Heard = Readonly<{ goodAt: number; isSaid: boolean }>;

/** What `heard` becomes with a good poll at `at`, after saying with `log` that polls work again when their loss was said. */
function heardAgain(heard: Heard, at: number, log: (line: string) => void): Heard {
  if (heard.isSaid) log(`polls work again, after ${minutesIn(at - heard.goodAt)} minutes without a good one level=info`);
  return { goodAt: at, isSaid: false };
}

/** What `heard` becomes with a failed poll at `at`, after having `sayIt` say, once, that there was no good one for {@link DEAF_AFTER_MS}. */
function stillDeaf(heard: Heard, at: number, sayIt: () => void): Heard {
  if (heard.isSaid || at - heard.goodAt < DEAF_AFTER_MS) return heard;
  sayIt();
  return { ...heard, isSaid: true };
}

const minutesIn = (ms: number): number => Math.floor(ms / MS_PER_MINUTE);

/** What is said after `ms` without a good poll, the last one failing with `reason`. */
const deafLine = (ms: number, reason: string): string => `no good poll for ${minutesIn(ms)} minutes, so messages are not heard: ${reason} level=error`;

/** What each turn of the listener's loop works with. */
type Polling = { provider: PollingProvider; offsets: ListenOptions["offsets"]; parts: Parameters<typeof handleBatch>[1]; signal: ListenOptions["signal"] };

/**
 * The `batch` polled from `cursor`, handled by `parts` and its offset kept in `offsets`: returns the cursor to ask from next.
 * The offset is written after the batch, never before: a crash in between re-asks for the same updates, and the core's dedupe turns that replay into `replayed`, which does nothing.
 * The offset is only the optimisation; the ledger is the memory.
 * @param given the loop's state: the offset file and the batch's handlers
 * @param given.offsets where the offset is kept
 * @param given.parts the handlers each update goes through
 * @param cursor the offset the batch was asked from
 * @param batch the polled batch
 */
async function handleAndKeep({ offsets, parts }: Polling, cursor: Cursor, batch: Batch): Promise<Cursor> {
  await handleBatch(batch.updates, parts);
  if (batch.cursor !== undefined && batch.cursor !== cursor) offsets.write(batch.cursor);
  return batch.cursor;
}

/**
 * Waits out the `error` of a failed turn, longer after each: returns the wait it took, after `previousMs`. Says so with `log` and waits with `sleep`. A conflict is thrown on, since no wait gets past it.
 * A 409 is fatal, not retryable: two pollers on one bot each steal the other's updates, and retrying makes this listener one of them forever.
 * @param error the failure of the poll
 * @param previousMs the last wait, or null when the last call succeeded
 * @param given the log and the wait seam
 * @param given.log where log lines go
 * @param given.sleep the wait seam
 * @param given.hearing told of a lost poll, to say when none has succeeded for long; a batch that could not be handled is not one, and stays an error
 */
async function backOff(error: unknown, previousMs: number | null, { log, sleep, hearing }: { log: (line: string) => void; sleep: ListenOptions["sleep"]; hearing: Hearing }): Promise<number> {
  if (error instanceof PollConflictError) throw error;
  const waited = nextBackoff(previousMs);
  const isLost = isLostPoll(error);
  const reason = reasonOf(isLost ? error.cause : error);
  log(`poll failed (${reason}); retrying in ${waited / MS_PER_SECOND}s${isLost ? " level=info" : ""}`);
  if (isLost) hearing.failed(reason);
  await sleep(waited);
  return waited;
}

/** The words of `error`, on one line. */
const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error)).replaceAll(/\s*\n\s*/g, " ");

/**
 * The next wait after a failure: 1, 2, 4 ... seconds up to the ceiling. PURE.
 * @param previousMs the last wait, or null when the last call succeeded
 */
export function nextBackoff(previousMs: number | null): number {
  return previousMs === null ? BACKOFF_INITIAL_MS : Math.min(previousMs * 2, BACKOFF_CEILING_MS);
}

/**
 * One batch: every update through the core, its button answered, what the core said done. THE OFFSET IS NOT TOUCHED HERE.
 * The core writes its ledger line before it answers, so a crash after that loses one message and never repeats one.
 * @param updates the updates of one batch
 * @param given the core's handler, the button answerer and the performer
 * @param given.inbound the core's inbound handler
 * @param given.inbound.handle turns one update into what the core says to do
 * @param given.answer answers a button press
 * @param given.perform does what the core said to do
 */
async function handleBatch(updates: any[], { inbound, answer, perform }: {
        inbound: { handle: (update: unknown) => Handled; }; answer: (update: any) => Promise<void>;
        perform: (action: Handled) => Promise<void>;
    }) {
  for (const update of updates) {
    await answer(update);
    await perform(inbound.handle(update));
  }
}

/**
 * What the core said to do, done. A failure of one step is logged and does not stop the next: a secret that could not be deleted still
 * gets its reply, and one update's failure never keeps the offset from moving past it.
 * The deletion comes first: the longer a credential sits in the chat, the longer it is there.
 * @param given the provider, the chairman, the forwarding hook and the log
 * @param given.provider the provider the actions are done through
 * @param given.chairman the chairman's user and chat
 * @param given.chairman.userId the chairman's user id
 * @param given.chairman.chatId the chairman's chat
 * @param given.onForward called with each forwarded message
 * @param given.log where log lines go
 */
function performerFor({ provider, chairman, onForward, log }: {
        provider: PollingProvider; chairman: { userId: number; chatId: number; }; onForward: (accepted: Readonly<Record<string, any>>) => Promise<void> | void;
        log: (line: string) => void;
    }): (action: Handled) => Promise<void> {
  return async (action) => {
    const leaving = chatToLeave(action, chairman.chatId);
    if (leaving !== null) await bestEffort(`leaveChat ${leaving}`, () => provider.leaveChat(leaving), log);
    if (action.action === "reply") await replyTo({ provider, log, action });
    if (action.action === "forward") await bestEffort("forward", () => onForward(action.accepted), log);
  };
}

async function bestEffort(what: string, step: () => Promise<unknown> | unknown, log: (line: string) => void): Promise<boolean> {
  try {
    await step();
    return true;
  } catch (error) {
    log(`${what} failed: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
}

async function replyTo({ provider, log, action }: { provider: PollingProvider; log: (line: string) => void; action: Extract<Handled, { action: "reply" }>; }): Promise<void> {
  const { deleteMessage: doomed, text } = action;
  if (doomed !== null) await bestEffort("deleteMessage", () => provider.deleteMessage(doomed), log);
  await bestEffort("reply", () => provider.send({ text }), log);
}

/**
 * Returns the chat to leave: a group, supergroup or channel that is not the chairman's.
 * @param action what the core said to do with the update
 * @param chairmanChatId the chairman's chat, which is never left
 */
function chatToLeave(action: Handled, chairmanChatId: number): number | null {
  if (action.action !== "ignore" || action.chatId === null || action.chatId === chairmanChatId) return null;
  return action.chatType !== null && GROUP_CHAT_TYPES.has(action.chatType) ? action.chatId : null;
}

/**
 * Answers the update's button press, if it carries one.
 * Every button press is answered, whoever pressed it and whatever became of it: an unanswered press leaves the chairman's button spinning.
 * The answer goes first and carries no text, so a stranger learns nothing, and what the handler does next can fail without leaving a button stuck.
 * @param given the provider, the chairman and the log
 * @param given.provider the provider that answers the press
 * @param given.chairman the chairman's user and chat
 * @param given.chairman.userId the chairman's user id
 * @param given.chairman.chatId the chairman's chat
 * @param given.log where log lines go
 */
function answererFor({ provider, log }: { provider: PollingProvider; chairman: { userId: number; chatId: number; }; log: (line: string) => void; }): (update: any) => Promise<void> {
  return async (update) => {
    const id = update?.callback_query?.id;
    if (typeof id !== "string") return;
    await provider.answerCallbackQuery(id).catch((error: Error) => log(`answerCallbackQuery failed: ${error.message}`));
  };
}
